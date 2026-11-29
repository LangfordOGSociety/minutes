/**
 * The web server's periodic passes, apart from its request handling (they were a block of timers inside serve.ts):
 *
 *   search index    every 2 min, in slices of ~40 ms; also when a search asks and the last pass is older than 30 s
 *   transcripts     put transcription start/finish/failure in the meetings' history, tell the operator (every 2 min)
 *   posters         a frame of each recording's video, one at a time (every 2 min)
 *   smaller copies  only when the web server itself encodes (RENDITIONS); the homelab has a GPU worker (src/encoder.ts)
 *   raw parts       KEEP_PARTS_DAYS, then failed attempts KEEP_FAILED_DAYS (hourly)
 *   sound           the sound of YouTube meetings, once their transcripts are done (every 5 min)
 *   webhooks        tell a registered address about transcripts and smaller copies (every 2 min), and send what is due (every 15 s)
 *
 * Every pass reads `recordings()` (the server's snapshot of the volume), never a scan of its own. Each is best effort: an error is
 * logged and the timer goes on. `stop()` clears the timers and ends the passes; a pass already running finishes.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import type { Audit } from "./audit.js";
import type { Sync } from "./feeds/sync.js";
import type { Scheduler } from "./jobs.js";
import type { Ops } from "./ops.js";
import { deleteAudio, pruneAttempts, pruneParts } from "./parts.js";
import type { Recording } from "./recordings.js";
import { Renditions } from "./renditions.js";
import type { Search } from "./search.js";
import { NAMES_FILE } from "./speakers.js";
import { Thumbs } from "./thumbs.js";
import { logger } from "./util.js";

const log = logger("web");

export interface BackgroundOpts {
  out: string;
  thumbnails?: boolean;
  renditions?: number[] | false;
  keepPartsDays?: number;
  keepFailedDays?: number;
  keepAudioDays?: number;
  /** The operator hears about transcripts by push (CAPTURE_NOTIFY_URL) or by email. */
  notifyOperator: boolean;
}

export interface BackgroundDeps {
  sched: Scheduler;
  sync: Sync;
  search: Search;
  ops: Ops;
  audit: Audit;
  /** The server's snapshot of the recordings (cached, rebuilt when something changes). */
  recordings: () => Recording[];
  /** Drop the server's snapshots now: something on disk changed under them. */
  invalidate: () => void;
  /** After a search index pass: email people whose alerts match (needs mail; the server decides). */
  indexed: () => void;
  /** Transcripts and smaller copies, so a webhook can be sent for ones that finished. */
  observe?: (recs: Recording[]) => void;
  /** Send webhook deliveries that are due. */
  deliver?: () => Promise<unknown>;
}

export function startBackground(o: BackgroundOpts, d: BackgroundDeps) {
  const { sched, sync, search, ops, audit, recordings } = d;
  let stopped = false;
  const timers: NodeJS.Timeout[] = [];
  const every = (ms: number, f: () => unknown): void => { const t = setInterval(f, ms); t.unref(); timers.push(t); };
  const later = (ms: number, f: () => unknown): void => { const t = setTimeout(f, ms); t.unref(); timers.push(t); };
  const system = { id: null, label: "system", ip: null };

  // --- the transcript search index, in slices so a first pass over thousands of transcripts doesn't stall the site ---
  let searchSyncedAt = 0, searchBusy = false;
  const syncSearch = (force = false): void => {
    if (stopped || searchBusy || (!force && Date.now() - searchSyncedAt < 30_000)) return;
    searchSyncedAt = Date.now();
    searchBusy = true;
    let items: Parameters<Search["sync"]>[0];
    let indexed = 0, removed = 0;
    try {
      items = sched.list().map((j) => ({ recSlug: j.slug, meetingId: j.meetingRef, file: path.join(o.out, j.slug, `${j.slug}.transcript.json`), namesFile: path.join(o.out, j.slug, NAMES_FILE) }))
        .filter((i) => existsSync(i.file));
    } catch (e) { searchBusy = false; log.warn("indexing transcripts for search failed", e); return; }
    const slice = (): void => {
      try {
        if (stopped) { searchBusy = false; return; }
        const r = search.sync(items, new Date(), 40);
        indexed += r.indexed; removed += r.removed;
        if (r.more) { setImmediate(slice); return; }
        searchBusy = false;
        if (indexed || removed) log.info(`transcript search: indexed ${indexed}, dropped ${removed}`);
        d.indexed();
      } catch (e) { searchBusy = false; log.warn("indexing transcripts for search failed", e); }
    };
    slice();
  };

  // --- transcription in the meetings' history, at the times the transcriber wrote, and the operator's messages ---
  const transcriptsSeen = new Map<string, string>();
  const recordTranscripts = (): void => {
    if (stopped) return;
    try {
      const when = (s: string | null | undefined) => { const t = s ? new Date(s) : null; return t && !Number.isNaN(t.getTime()) ? t : null; };
      for (const r of recordings()) {
        const t = r.transcript;
        const sig = t ? `${t.status}|${t.started}|${t.finished}|${t.updated}` : "";
        if (transcriptsSeen.get(r.slug) === sig) continue;   // nothing new since the last pass
        const job = t ? sched.jobBySlug(r.slug) : undefined;
        const m = t && job ? sched.meetings.get(job.meetingRef) : undefined;
        if (!t || !m) continue;
        transcriptsSeen.set(r.slug, sig);
        const started = when(t.started);
        if (started) sync.transcriptEvent(m, `${r.slug}:started:${t.started}`, "transcript_started", started, { recording: r.slug }, "transcription started");
        if (t.status === "done" && when(t.finished)) sync.transcriptEvent(m, `${r.slug}:done:${t.finished}`, "transcript_done", when(t.finished)!, { recording: r.slug }, "transcript ready");
        if (t.status === "failed") sync.transcriptEvent(m, `${r.slug}:failed:${t.started ?? ""}`, "transcript_failed", when(t.updated) ?? new Date(), { recording: r.slug }, "transcription failed");
      }
    } catch (e) { log.warn("recording transcription history failed", e); }
  };
  const checkTranscripts = (): void => {
    recordTranscripts();
    try { d.observe?.(recordings()); } catch (e) { log.warn("checking recordings for webhooks failed", e); }
    if (stopped || !o.notifyOperator) return;
    try { ops.transcripts(recordings()); } catch (e) { log.warn("checking transcripts for the operator failed", e); }
  };
  every(15_000, () => { void d.deliver?.().catch((e) => log.warn("sending webhooks failed", e)); });
  every(120_000, () => { syncSearch(true); checkTranscripts(); });
  setImmediate(() => { syncSearch(true); checkTranscripts(); });

  // --- poster images ---
  const thumbs = new Thumbs();
  const syncThumbs = (): Promise<number> => {
    const todo = recordings().filter((r) => r.video && !r.audioOnly && !r.files.thumb)
      .map((r) => ({ slug: r.slug, video: path.join(o.out, r.slug, r.video!), dest: path.join(o.out, r.slug, `${r.slug}.jpg`), duration: r.duration }));
    return todo.length ? thumbs.run(todo).catch((e) => { log.warn("making posters failed", e); return 0; }) : Promise.resolve(0);
  };
  every(120_000, () => { if (o.thumbnails !== false) void syncThumbs(); });
  if (o.thumbnails !== false) setImmediate(() => void syncThumbs());

  // --- smaller copies, when this process encodes them: one at a time, never while a capture runs or is about to ---
  const renditions = new Renditions(o.renditions === false ? [] : o.renditions);
  const captureBusy = (): boolean => {
    const now = Date.now();
    return sched.list().some((j) => j.status === "running" || j.status === "stopping" || j.status === "queued" || (j.status === "scheduled" && Date.parse(j.start) - now < 30 * 60_000));
  };
  const syncRenditions = (): Promise<number> => {
    if (o.renditions === false || stopped || captureBusy()) return Promise.resolve(0);
    const todo = recordings().filter((r) => r.video && r.public && !r.audioOnly)
      .map((r) => ({ slug: r.slug, video: r.video!, dir: path.join(o.out, r.slug), duration: r.duration, have: r.renditions.map((x) => x.height) }));
    return renditions.run(todo, () => stopped || captureBusy()).then((n) => { if (n) d.invalidate(); return n; }, (e) => { log.warn("making smaller copies failed", e); return 0; });
  };
  every(5 * 60_000, () => void syncRenditions());
  if (o.renditions !== false) later(30_000, () => void syncRenditions());

  // --- raw parts of verified recordings, then failed attempts ---
  let pruning = false;
  const syncParts = async (): Promise<void> => {
    if (!o.keepPartsDays || stopped || pruning) return;
    pruning = true;
    try {
      const gone = await pruneParts({ out: o.out, days: o.keepPartsDays, isBusy: (slug) => sched.activeSlugs().has(slug) || sched.jobBySlug(slug)?.status !== "done" });
      if (gone.length) audit.record(system, "recording.parts.prune", { type: "recording", id: "", label: `${gone.length} recording(s)` }, null,
        { recordings: gone.map(([s, b]) => `${s} (${Math.round(b / 1e6)} MB)`).join(", ").slice(0, 500) });
    } catch (e) { log.warn("removing raw parts failed", e); }
    finally { pruning = false; }
  };
  const syncFailed = async (): Promise<void> => {
    if (!o.keepFailedDays || stopped) return;
    try {
      const have = new Set(recordings().filter((r) => r.video).map((r) => r.slug));
      const gone = await pruneAttempts({ out: o.out, days: o.keepFailedDays, jobs: sched.list().map((j) => ({ slug: j.slug, meetingRef: j.meetingRef, status: j.status })),
        hasVideo: (slug) => have.has(slug), isBusy: (slug) => sched.activeSlugs().has(slug) });
      if (gone.length) {
        d.invalidate();
        audit.record(system, "recording.failed.prune", { type: "recording", id: "", label: `${gone.length} attempt(s)` }, null, { attempts: gone.map(([s, b]) => `${s} (${Math.round(b / 1e5) / 10} MB)`).join(", ").slice(0, 500) });
      }
    } catch (e) { log.warn("removing failed attempts failed", e); }
  };
  every(3_600_000, () => { void syncParts(); void syncFailed(); });
  if (o.keepPartsDays) later(120_000, () => void syncParts());
  if (o.keepFailedDays) later(150_000, () => void syncFailed());

  // --- the sound of YouTube meetings, once their transcripts are done: nothing of YouTube's video is kept ---
  const syncAudio = (): void => {
    if (stopped) return;
    try {
      for (const r of recordings()) {
        if (!r.audioOnly || r.audioGone || r.active || r.transcript?.status !== "done" || sched.activeSlugs().has(r.slug)) continue;
        if (deleteAudio({ out: o.out, slug: r.slug, days: o.keepAudioDays ?? 0 }) !== null) d.invalidate();
      }
    } catch (e) { log.warn("deleting the sound of finished transcripts failed", e); }
  };
  every(5 * 60_000, syncAudio);
  later(60_000, syncAudio);

  return {
    syncSearch, syncThumbs, syncRenditions, syncParts, syncFailed, syncAudio, checkTranscripts,
    stop(): void { stopped = true; for (const t of timers) { clearInterval(t); clearTimeout(t); } },
  };
}

export type Background = ReturnType<typeof startBackground>;
