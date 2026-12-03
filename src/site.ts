/**
 * The public site's model: meetings as the public sees them (/, /m/:slug).
 *
 * A public meeting is a meeting row plus what became of it: its capture jobs
 * (is it live, did it fail), its recording folder (is there a video, a
 * transcript, how far is the transcriber) and its history. The public id is
 * the meeting's slug. Nothing here carries a join link, a meeting number,
 * the feed, an error text, the log or the bot's display: those fields don't
 * exist on these types.
 *
 * Visible = not hidden, not a duplicate of another meeting, and not waiting
 * for (or refused at) review. A meeting that disappeared from its feed
 * before it happened is not shown; one that has a recording always is.
 */
import type { Job } from "./jobs.js";
import { isArchive, platformFor } from "./platforms/registry.js";
import { videoIdOf } from "./platforms/youtube.js";
import type { Meeting } from "./meetings.js";
import type { PublicRecording, Recording } from "./recordings.js";
import { toPublic } from "./recordings.js";
import type { ChangeKind, MeetingChange } from "./feeds/sync.js";

export type Stage = "upcoming" | "live" | "stitching" | "video_ready" | "ready" | "failed" | "not_recorded" | "cancelled";

/** A meeting that is neither over nor recorded this long after its start is "not recorded". */
export const OVER_AFTER_MS = 4 * 3_600_000;
/** A finished capture with no video yet is "processing" this long, then "failed". */
export const STITCH_WAIT_MS = 6 * 3_600_000;

export interface PublicEmbed { provider: "youtube"; id: string }

export interface PublicDoc { title: string; type: string | null; url: string; copy: string | null }

/** How to join a meeting that is about to happen or happening. Zoom: from the meeting number only, never the passcode (Zoom asks for that itself).
 *  Microsoft Teams: the join link the municipality itself publishes on its public page (a feed's "Join link" document); `id` is null when
 *  the link has no number. */
export interface PublicJoin { platform: string; id: string | null; url: string }

export interface PublicMeeting {
  id: string;                    // the slug
  title: string;
  body: string | null;
  start: string;
  end: string | null;
  stage: Stage;
  cancelled: boolean;
  agendaUrl: string | null;
  pageUrl: string | null;        // the meeting on the city's own site
  streamUrl: string | null;      // the city's own live/recorded video page
  /** Which municipality or feed it comes from (the feed's name, e.g. "Langford Council"); null for a meeting entered by hand. */
  source: string | null;
  /** The feed's badge color ("#rrggbb"), if an admin chose one. */
  sourceColor: string | null;
  documents: PublicDoc[];
  join: PublicJoin | null;
  hasVideo: boolean;
  /** A video to embed from the video site itself instead of playing our own copy (YouTube). */
  embed: PublicEmbed | null;
  hasTranscript: boolean;
  /** A poster frame of the recording, as a path on this site (/media/...), when there is one. */
  poster: string | null;
  duration: number | null;
  live: boolean;
}

export type PublicChangeKind = "added" | "date_changed" | "time_changed" | "cancelled" | "reinstated" |
  "document_added" | "document_changed" | "document_removed" | "join_started" | "join_waiting" | "join_admitted" | "join_not_admitted" | "recording_started" | "recording_ended" | "stitch_started" | "stitch_ended" |
  "encoding_started" | "encoding_ended" | "transcript_started" | "transcript_done" | "transcript_failed";

/** The kinds of change the public sees. Not link changes, review decisions, merges, feed removals. */
export const PUBLIC_KINDS: ChangeKind[] = ["added", "date_changed", "time_changed", "cancelled", "reinstated",
  "document_added", "document_changed", "document_removed", "join_started", "join_waiting", "join_admitted", "join_not_admitted", "recording_started", "recording_ended", "stitch_started", "stitch_ended",
  "encoding_started", "encoding_ended", "transcript_started", "transcript_done", "transcript_failed"];

/** The kinds that are the meeting's own story, and the ones that are the pipeline's bookkeeping: a meeting's history shows both, but the site-wide
 *  "recent updates" and /api/changes carry only the first. */
export const PIPELINE_KINDS: ChangeKind[] = ["join_started", "join_waiting", "join_admitted", "join_not_admitted", "recording_started", "recording_ended", "stitch_started", "stitch_ended", "encoding_started", "encoding_ended", "transcript_started"];
export const NEWS_KINDS: ChangeKind[] = PUBLIC_KINDS.filter((k) => !PIPELINE_KINDS.includes(k));

export interface PublicChange {
  at: string;
  kind: PublicChangeKind;
  meeting: { id: string; title: string; source: string | null };
  from: string | null;           // start before (date/time changes)
  to: string | null;             // start after (added, date/time changes)
  doc: { title: string; type: string | null; url: string | null } | null;
  /** A short plain-words note for the recording's own events ("2 parts, 1 h 4 min", "720p, 480p, 360p"); null otherwise. */
  detail: string | null;
}

const httpUrl = (u: string | undefined): string | null => (u && /^https?:\/\//i.test(u) ? u : null);

export function visible(m: Meeting): boolean {
  return m.visibility === "public" && !m.duplicateOf && m.review !== "pending" && m.review !== "rejected";
}

/** Where a meeting is, for the page's "stage". */
export function stageOf(m: Meeting, jobs: readonly Job[], rec: Recording | undefined, now: number): Stage {
  // A finished video being imported (a Granicus clip) isn't a meeting in progress, whatever its date: it is being processed.
  const running = jobs.filter((j) => j.status === "running" || j.status === "stopping");
  if (running.length) return running.every((j) => isArchive(j.link)) ? "stitching" : "live";
  if (rec?.video) return rec.files.transcript ? "ready" : "video_ready";
  // A cancellation after the video exists keeps the video (handled above). With no video, it is cancelled.
  if (m.status === "cancelled") return "cancelled";
  const last = jobs.at(-1);
  const start = Date.parse(m.start);
  if (last && (last.status === "scheduled" || last.status === "queued")) return now < start + OVER_AFTER_MS ? "upcoming" : "not_recorded";
  if (last?.status === "done") {
    const ended = Date.parse(last.endedAt ?? "") || start;
    return now - ended < STITCH_WAIT_MS ? "stitching" : "failed";
  }
  if (last && ["failed", "interrupted", "stopped"].includes(last.status)) return "failed";
  // A later cancelled attempt must not hide an earlier failure when nothing is waiting and there is no video.
  if (jobs.some((j) => j.status === "failed" || j.status === "interrupted" || j.status === "stopped")) return "failed";
  // No capture at all (listed only, or its job was cancelled).
  // A feed's end more than 8 h after the start is a mistake (PrimeGov once gave 11 h); rows saved before the parser ignored it still hold one.
  const given = m.endEst ? Date.parse(m.endEst) : NaN;
  const end = given - start <= 8 * 3_600_000 ? given : start + OVER_AFTER_MS;
  return now < Math.max(end, start + 2 * 3_600_000) ? "upcoming" : "not_recorded";
}

/** Upcoming section: not over, or live. A cancelled meeting stays there until its time passes. */
export function isUpcoming(p: PublicMeeting, now: number): boolean {
  if (p.stage === "upcoming" || p.stage === "live") return true;
  return p.stage === "cancelled" && Date.parse(p.start) + 2 * 3_600_000 > now;
}

/** A Zoom join link for an upcoming or live meeting that a feed (or its documents) published; hand-entered links stay private. */
export function joinOf(m: Meeting, stage: Stage): PublicJoin | null {
  if (!m.feedId || (stage !== "upcoming" && stage !== "live")) return null;
  return zoomJoin(m) ?? teamsJoin(m);
}

function zoomJoin(m: Meeting): PublicJoin | null {
  if (!m.link) return null;
  const p = platformFor(m.link);
  if (!p || p.id !== "zoom") return null;
  const url = p.publicUrl?.(m.link), id = p.publicId(m.link);
  if (!url || !/^\d{9,12}$/.test(id)) return null;
  const spaced = id.length === 11 ? `${id.slice(0, 3)} ${id.slice(3, 7)} ${id.slice(7)}` : id;
  return { platform: p.label, id: spaced, url };
}

/** Document type a feed gives a meeting's join link on a platform minutes can't join (Teams). */
export const JOIN_DOC = "Join link";

export function teamsJoin(m: Meeting): PublicJoin | null {
  for (const d of m.documents ?? []) {
    if (d.type !== JOIN_DOC) continue;
    try {
      const u = new URL(d.url);
      if (u.protocol !== "https:" || !/^(teams\.microsoft\.com|teams\.live\.com)$/i.test(u.hostname)) continue;
      const id = /^\/meet\/(\d{9,20})$/.exec(u.pathname)?.[1];
      return { platform: "Microsoft Teams", id: id ? id.replace(/(\d{3})(?=\d)/g, "$1 ") : null, url: u.toString() };
    } catch { /* not a URL */ }
  }
  return null;
}

/** The YouTube video a meeting is on, when its join link or stream page is one: the page embeds it. */
export function embedOf(m: Meeting): PublicEmbed | null {
  if (m.status === "cancelled") return null;
  for (const u of [m.link, m.streamUrl]) {
    const id = u ? videoIdOf(u) : null;
    if (id) return { provider: "youtube", id };
  }
  return null;
}

export function toPublicMeeting(m: Meeting, jobs: readonly Job[], rec: Recording | undefined, now: number, copies?: Map<string, string>, source?: string | null, sourceColor?: string | null): PublicMeeting {
  const stage = stageOf(m, jobs, rec, now);
  const embed = embedOf(m);
  return {
    id: m.slug, title: m.title, body: m.body ?? null, start: m.start, end: m.endEst ?? null, stage,
    cancelled: m.status === "cancelled",
    agendaUrl: httpUrl(m.agendaUrl), pageUrl: httpUrl(m.pageUrl), streamUrl: httpUrl(m.streamUrl),
    documents: (m.documents ?? []).flatMap((d) => { if (d.type === JOIN_DOC) return []; const url = httpUrl(d.url); return url ? [{ title: d.title, type: d.type ?? null, url, copy: copies?.get(d.url) ?? null }] : []; }),
    source: source ?? null, sourceColor: source ? sourceColor ?? null : null,
    join: joinOf(m, stage),
    hasVideo: (!!rec?.video && !rec.audioOnly && stage !== "cancelled") || embed !== null, embed, hasTranscript: !!rec?.files.transcript && stage !== "cancelled",
    poster: rec?.public && rec.files.thumb && stage !== "cancelled" ? `/media/${encodeURIComponent(rec.slug)}/${encodeURIComponent(rec.files.thumb)}` : null,
    duration: rec?.duration ?? null, live: stage === "live",
  };
}

/** The recording to show for a meeting: the latest capture with a video, else the latest with a folder. */
export function recordingOf(jobs: readonly Job[], recs: Map<string, Recording>): Recording | undefined {
  const mine = jobs.map((j) => recs.get(j.slug)).filter((r): r is Recording => !!r);
  return [...mine].reverse().find((r) => r.video) ?? mine.at(-1);
}

export function publicChange(c: MeetingChange, m: { slug: string; title: string }, source: string | null = null): PublicChange | null {
  if (!PUBLIC_KINDS.includes(c.kind)) return null;
  const s = (r: Record<string, unknown> | null, k: string): string | null => (typeof r?.[k] === "string" ? r[k] as string : null);
  const d = c.kind.startsWith("document_") ? (c.after ?? c.before) : null;
  if (d && d.type === JOIN_DOC) return null;   // a join link is shown as the join box, not as a document that came and went
  return {
    at: c.at, kind: c.kind as PublicChangeKind, meeting: { id: m.slug, title: m.title, source },
    from: s(c.before, "start"), to: s(c.after, "start"),
    detail: PIPELINE_KINDS.includes(c.kind) && typeof c.after?.detail === "string" ? c.after.detail as string : null,
    doc: d && typeof d.title === "string" ? { title: d.title, type: typeof d.type === "string" ? d.type : null,
      url: c.kind === "document_removed" ? null : httpUrl(typeof d.url === "string" ? d.url : undefined) } : null,
  };
}

/** A document a feed drops and lists again within a day (a city's page flickering) is not news: remove such add/remove pairs. */
export function collapseDocFlaps(list: PublicChange[], windowMs = 24 * 3_600_000): PublicChange[] {
  const isDoc = (c: PublicChange) => c.kind === "document_added" || c.kind === "document_removed";
  const key = (c: PublicChange) => `${c.meeting.id}|${c.doc?.title ?? ""}`;
  const drop = new Set<PublicChange>();
  const last = new Map<string, PublicChange>();
  for (const c of [...list].filter(isDoc).sort((a, b) => a.at.localeCompare(b.at))) {
    const prev = last.get(key(c));
    if (prev && prev.kind !== c.kind && Date.parse(c.at) - Date.parse(prev.at) <= windowMs && !drop.has(prev)) { drop.add(prev); drop.add(c); last.delete(key(c)); }
    else last.set(key(c), c);
  }
  return list.filter((c) => !drop.has(c));
}

/** One recording as /api/recordings gives it (public fields only). */
export const recordingView = (r: Recording | undefined): PublicRecording | null => (r ? toPublic(r) : null);

export interface ListQuery { scope: "upcoming" | "past"; body?: string; source?: string; from?: Date; to?: Date; q?: string; limit: number; offset: number }

export function filterMeetings(all: PublicMeeting[], q: ListQuery, now: number): { meetings: PublicMeeting[]; total: number } {
  const needle = q.q?.trim().toLowerCase();
  let list = all.filter((p) => (q.scope === "upcoming") === isUpcoming(p, now));
  if (q.source) list = list.filter((p) => (p.source ?? "").toLowerCase() === q.source!.toLowerCase());
  if (q.body) list = list.filter((p) => (p.body ?? "").toLowerCase() === q.body!.toLowerCase());
  if (q.from) list = list.filter((p) => Date.parse(p.start) >= q.from!.getTime());
  if (q.to) list = list.filter((p) => Date.parse(p.start) < q.to!.getTime());
  if (needle) list = list.filter((p) => p.title.toLowerCase().includes(needle) || (p.body ?? "").toLowerCase().includes(needle));
  list.sort((a, b) => q.scope === "upcoming" ? a.start.localeCompare(b.start) : b.start.localeCompare(a.start));
  return { meetings: list.slice(q.offset, q.offset + q.limit), total: list.length };
}
