/**
 * Reports on transcript lines. Anyone reading a meeting may flag a line they think is wrong (a reason and a comment, no account
 * needed); admins review the reports on /admin/flags: correct the words (edits.ts), mark a line fixed (for example after renaming a
 * speaker's voice), or dismiss it. Reports are private to admins: no public page or API shows them, and a reader never sees whether
 * a line was reported.
 *
 * A report is about a LINE (a segment of the transcript, found by its start time), copied when it is made (text, speaker, meeting
 * title) so it still reads right after the transcript is made again. Several readers flagging one line are separate reports; an admin
 * acts on the line, which resolves every open report of it at once. Abuse limits (per client address, per recording, per line, a hidden
 * field only a bot fills) are the server's; this class holds the rules that belong to the data.
 */
import { randomUUID } from "node:crypto";
import type { DB } from "./db.js";
import { tx } from "./db.js";

export const REASONS = {
  speaker: "Incorrect speaker",
  transcription: "Incorrect transcription",
  timing: "Out of sync with the video",
  private: "Private or sensitive information",
  offensive: "Offensive or inappropriate",
  other: "Something else",
} as const;
export type Reason = keyof typeof REASONS;
export type FlagStatus = "open" | "resolved" | "dismissed";
export type Action = "corrected" | "fixed" | "dismissed";

export const MAX_COMMENT = 1000;
const MAX_NOTE = 500;
const MAX_PER_LINE = 25;
const MAX_OPEN_PER_RECORDING = 500;

export class FlagError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export interface FlagRow {
  id: string; recSlug: string; meetingSlug: string; meetingTitle: string; index: number; start: number; text: string; speaker: string | null;
  reason: Reason; reasonLabel: string; comment: string; byAccount: boolean; status: FlagStatus; note: string | null; resolvedBy: string | null; resolvedAt: string | null; createdAt: string;
}
interface Row { id: string; rec_slug: string; meeting_slug: string; meeting_title: string; seg_index: number; seg_start: number; seg_text: string; speaker: string | null; reason: string; comment: string; user_id: string | null; status: string; note: string | null; resolved_by: string | null; resolved_at: string | null; created_at: string }

const view = (r: Row): FlagRow => ({
  id: r.id, recSlug: r.rec_slug, meetingSlug: r.meeting_slug, meetingTitle: r.meeting_title, index: r.seg_index, start: r.seg_start, text: r.seg_text, speaker: r.speaker,
  reason: r.reason as Reason, reasonLabel: REASONS[r.reason as Reason] ?? r.reason, comment: r.comment, byAccount: !!r.user_id, status: r.status as FlagStatus, note: r.note,
  resolvedBy: r.resolved_by, resolvedAt: r.resolved_at, createdAt: r.created_at,
});

export function cleanComment(v: unknown, required: boolean): string {
  const t = typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim() : "";
  if (required && !t) throw new FlagError("please say what is wrong");
  if (t.length > MAX_COMMENT) throw new FlagError(`please keep the comment under ${MAX_COMMENT} characters`);
  return t;
}

export class Flags {
  constructor(private readonly db: DB) {}

  /** Record a report. `line` is what the SERVER found at that place of the transcript, not what the browser said it is. */
  create(i: { recSlug: string; meetingSlug: string; meetingTitle: string; index: number; start: number; text: string; speaker: string | null; reason: unknown; comment: unknown; userId: string | null }): { id: string; duplicate: boolean } {
    if (typeof i.reason !== "string" || !(i.reason in REASONS)) throw new FlagError("choose what is wrong with this line");
    const comment = cleanComment(i.comment, i.reason === "other");
    const line = this.db.prepare("SELECT COUNT(*) n FROM transcript_flags WHERE rec_slug = ? AND ABS(seg_start - ?) < 0.01 AND status = 'open'").get(i.recSlug, i.start) as { n: number };
    if (i.userId && this.db.prepare("SELECT 1 FROM transcript_flags WHERE rec_slug = ? AND ABS(seg_start - ?) < 0.01 AND reason = ? AND user_id = ? AND status = 'open'").get(i.recSlug, i.start, i.reason, i.userId)) return { id: "", duplicate: true };
    if (line.n >= MAX_PER_LINE) return { id: "", duplicate: true };
    const open = this.db.prepare("SELECT COUNT(*) n FROM transcript_flags WHERE rec_slug = ? AND status = 'open'").get(i.recSlug) as { n: number };
    if (open.n >= MAX_OPEN_PER_RECORDING) throw new FlagError("this meeting has a lot of reports waiting already: thank you, an admin will get to them", 429);
    const id = randomUUID();
    this.db.prepare("INSERT INTO transcript_flags (id, rec_slug, meeting_slug, meeting_title, seg_index, seg_start, seg_text, speaker, reason, comment, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, i.recSlug, i.meetingSlug, i.meetingTitle.slice(0, 200), i.index, i.start, i.text.slice(0, 2000), i.speaker, i.reason, comment, i.userId, new Date().toISOString());
    return { id, duplicate: false };
  }

  get(id: string): FlagRow | undefined {
    const r = this.db.prepare("SELECT * FROM transcript_flags WHERE id = ?").get(id) as Row | undefined;
    return r ? view(r) : undefined;
  }

  counts(): Record<FlagStatus, number> & { private: number } {
    const c = { open: 0, resolved: 0, dismissed: 0, private: 0 };
    for (const r of this.db.prepare("SELECT status, COUNT(*) n FROM transcript_flags GROUP BY status").all() as { status: FlagStatus; n: number }[]) c[r.status] = r.n;
    c.private = (this.db.prepare("SELECT COUNT(*) n FROM transcript_flags WHERE status = 'open' AND reason = 'private'").get() as { n: number }).n;
    return c;
  }

  /** Reports, private and offensive ones first, then oldest first for a queue (newest first once handled). */
  list(o: { status?: FlagStatus | "all"; reason?: string; limit?: number; offset?: number } = {}): FlagRow[] {
    const where: string[] = [], args: (string | number)[] = [];
    if (o.status && o.status !== "all") { where.push("status = ?"); args.push(o.status); }
    if (o.reason && o.reason in REASONS) { where.push("reason = ?"); args.push(o.reason); }
    const order = o.status === "open" || !o.status
      ? "CASE reason WHEN 'private' THEN 0 WHEN 'offensive' THEN 1 ELSE 2 END, rec_slug, seg_start, created_at"
      : "COALESCE(resolved_at, created_at) DESC, rec_slug, seg_start, created_at";
    const limit = Math.min(Math.max(Math.floor(o.limit ?? 200), 1), 500), offset = Math.max(Math.floor(o.offset ?? 0), 0);
    return (this.db.prepare(`SELECT * FROM transcript_flags ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, limit, offset) as unknown as Row[]).map(view);
  }

  /**
   * Act on the line a report is about: every open report of that line gets the same outcome. `corrected` and `fixed` mean the
   * line was dealt with (corrected: its words changed, see edits.ts); `dismissed` means nothing was wrong. Returns how many.
   */
  resolve(id: string, action: Action, note: unknown, by: string): { count: number; line: FlagRow } {
    const f = this.get(id);
    if (!f) throw new FlagError("no such report", 404);
    if (f.status !== "open") throw new FlagError("that report has been dealt with already", 409);
    const n = typeof note === "string" ? note.replace(/\s+/g, " ").trim() : "";
    if (n.length > MAX_NOTE) throw new FlagError(`a note is at most ${MAX_NOTE} characters`);
    const status: FlagStatus = action === "dismissed" ? "dismissed" : "resolved";
    const r = this.db.prepare("UPDATE transcript_flags SET status = ?, note = ?, resolved_by = ?, resolved_at = ? WHERE rec_slug = ? AND ABS(seg_start - ?) < 0.01 AND status = 'open'")
      .run(status, n ? `${action === "corrected" ? "Corrected" : action === "fixed" ? "Fixed" : "Dismissed"}: ${n}` : action === "corrected" ? "Corrected" : action === "fixed" ? "Fixed" : null, by, new Date().toISOString(), f.recSlug, f.start);
    return { count: Number(r.changes), line: this.get(id)! };
  }

  /** Back to open: every handled report of that line. */
  reopen(id: string): number {
    const f = this.get(id);
    if (!f) throw new FlagError("no such report", 404);
    if (f.status === "open") throw new FlagError("that report is open already", 409);
    return tx(this.db, () => Number(this.db.prepare("UPDATE transcript_flags SET status = 'open', note = NULL, resolved_by = NULL, resolved_at = NULL WHERE rec_slug = ? AND ABS(seg_start - ?) < 0.01 AND status = ?")
      .run(f.recSlug, f.start, f.status).changes));
  }
}
