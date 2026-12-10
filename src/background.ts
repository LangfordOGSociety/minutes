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
import type { WordFix } from "./corrections.js";
import { existsSync } from "node:fs";
import path from "node:path";
import type { Audit } from "./audit.js";
import type { ChangeKind, Sync } from "./feeds/sync.js";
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
  /** The word corrections of a recording's municipality (corrections.ts), put into what the search index holds. */
  fixFor?: (slug: string) => WordFix | null;
  /** After a search index pass: email people whose alerts match (needs mail; the server decides). */
  indexed: () => void;
  /** Transcripts and smaller copies, so a webhook can be sent for ones that finished. */
  observe?: (recs: Recording[]) => void;
  /** Send webhook deliveries that are due. */
  deliver?: () => Promise<unknown>;
  /** Take in the clips the transcriber has turned into voices (cheap when none are waiting). */
  voices?: () => void;
  /** Name voices that match a taught person closely (autoname.ts); cheap when nothing changed. */
  autoNames?: () => void;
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
      items = sched.list().map((j) => ({ recSlug: j.slug, meetingId: j.meetingRef, file: path.join(o.out, j.slug, `${j.slug}.transcript.json`), namesFile: path.join(o.out, j.slug, NAMES_FILE), fix: d.fixFor?.(j.slug) ?? null }))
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

  // --- the recording's life in the meetings' history (and so in webhooks), at the times the files say: recording, stitching, smaller
  // copies and transcription. Noticed from the folders every 2 minutes; each event once (keyed by what happened and when). ---
  const transcriptsSeen = new Map<string, string>();
  const words = (s: number) => { const m = Math.max(1, Math.round(s / 60)); return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`; };
  const recordTranscripts = (): void => {
    if (stopped) return;
    try {
      const when = (s: string | null | undefined) => { const t = s ? new Date(s) : null; return t && !Number.isNaN(t.getTime()) ? t : null; };
      for (const r of recordings()) {
        const t = r.transcript, tl = r.timeline;
        const sig = `${t ? `${t.status}|${t.started}|${t.finished}|${t.updated}` : ""}#${JSON.stringify(tl)}#${r.duration ?? ""}`;
        if (transcriptsSeen.get(r.slug) === sig) continue;   // nothing new since the last pass
        const job = sched.jobBySlug(r.slug);
        const m = job ? sched.meetings.get(job.meetingRef) : undefined;
        if (!m) continue;
        transcriptsSeen.set(r.slug, sig);
        const rec = r.slug;
        // Recording: from the first part's start to the last part's end (not while a capture still runs).
        // The way in: joining, held in a lobby, let in (or not). One entry per moment, at the time the capture noted it.
        const WAYS: Record<string, [string, (a: { waitedMs?: number; refused?: boolean; retryInMs?: number }) => string]> = {
          join_started: ["recorder joining", () => ""],
          join_waiting: ["waiting to be let in", () => ""],
          join_admitted: ["let in", (a) => (a.waitedMs && a.waitedMs > 30_000 ? `after ${words(a.waitedMs / 1000)}` : "")],
          join_not_admitted: ["not let in", (a) => (a.refused ? "The meeting refused the recorder" + (a.retryInMs ? `, trying again in ${words(a.retryInMs / 1000)}` : "") : a.waitedMs ? `The recorder was not let in after ${words(a.waitedMs / 1000)}` : "The recorder was not let in")],
        };
        for (const a of tl.access) {
          const w = WAYS[a.kind], at = when(a.t);
          if (!w || !at) continue;
          sync.observedEvent(m, `${rec}:${a.kind}:${a.t}`, a.kind as ChangeKind, at, { recording: rec, detail: w[1](a) }, w[0]);
        }
        const rs = when(tl.recordingStarted);
        if (rs) sync.observedEvent(m, `${rec}:recording_started:${tl.recordingStarted}`, "recording_started", rs, { recording: rec }, "recording started");
        const re = !r.active && job && !["running", "stopping", "queued", "scheduled"].includes(job.status) ? when(tl.recordingEnded) : null;
        if (re && rs) {
          const seconds = Math.max(0, Math.round((re.getTime() - rs.getTime()) / 1000));
          sync.observedEvent(m, `${rec}:recording_ended:${tl.recordingEnded}`, "recording_ended", re,
            { recording: rec, parts: r.parts.length, seconds, detail: `${words(seconds)}${r.parts.length > 1 ? `, ${r.parts.length} parts` : ""}` }, "recording ended");
        }
        const ss = when(tl.stitchStarted), se = when(tl.stitchEnded);
        if (ss) sync.observedEvent(m, `${rec}:stitch_started:${tl.stitchStarted}`, "stitch_started", ss, { recording: rec, parts: r.parts.length }, "stitching started");
        if (se && r.video) sync.observedEvent(m, `${rec}:stitch_ended:${tl.stitchEnded}`, "stitch_ended", se,
          { recording: rec, ...(r.duration ? { seconds: r.duration, detail: words(r.duration) } : {}) }, "stitching ended");
        const en = tl.encoding;
        if (en && when(en.started)) {
          const heights = en.heights.map((h) => `${h}p`).join(", ");
          sync.observedEvent(m, `${rec}:encoding_started:${en.started}`, "encoding_started", when(en.started)!,
            { recording: rec, heights: en.heights, encoder: en.encoder ?? "x264", detail: heights }, "smaller copies started");
          if (en.finished && en.status !== "running" && en.status !== "interrupted") {
            sync.observedEvent(m, `${rec}:encoding_ended:${en.finished}`, "encoding_ended", when(en.finished)!,
              { recording: rec, status: en.status, heights: en.heights, encoder: en.encoder ?? "x264", ...(en.error ? { error: en.error } : {}),
                detail: en.status === "done" ? heights : en.status === "failed" ? "failed" : `${heights}, some failed` }, "smaller copies ended");
          }
        }
        // Transcription.
        if (!t) continue;
        const started = when(t.started);
        if (started) sync.transcriptEvent(m, `${r.slug}:started:${t.started}`, "transcript_started", started, { recording: r.slug }, "transcription started");
        if (t.status === "done" && when(t.finished)) sync.transcriptEvent(m, `${r.slug}:done:${t.finished}`, "transcript_done", when(t.finished)!, { recording: r.slug }, "transcript ready");
        if (t.status === "failed") sync.transcriptEvent(m, `${r.slug}:failed:${t.started ?? ""}`, "transcript_failed", when(t.updated) ?? new Date(), { recording: r.slug }, "transcription failed");
      }
    } catch (e) { log.warn("recording history events failed", e); }
  };
  const checkTranscripts = (): void => {
    recordTranscripts();
    try { d.observe?.(recordings()); } catch (e) { log.warn("checking recordings for webhooks failed", e); }
    if (stopped || !o.notifyOperator) return;
    try { ops.transcripts(recordings()); } catch (e) { log.warn("checking transcripts for the operator failed", e); }
  };
  every(10_000, () => { try { d.voices?.(); } catch (e) { log.warn("reading taught voices failed", e); } });
  every(15_000, () => { void d.deliver?.().catch((e) => log.warn("sending webhooks failed", e)); });
  const names = (): void => { try { d.autoNames?.(); } catch (e) { log.warn("naming voices automatically failed", e); } };
  every(120_000, () => { names(); syncSearch(true); checkTranscripts(); });
  setImmediate(() => { names(); syncSearch(true); checkTranscripts(); });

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
