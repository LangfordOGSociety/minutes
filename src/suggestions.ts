/**
 * Names readers suggest for voices nobody has named yet ("Speaker 4"). Anyone reading a meeting may say who they think a voice is
 * (a name and, if they like, how they know); admins see the suggestions on /admin/flags, grouped by voice with how many readers said the
 * same name, and accept one (it becomes the voice's name, exactly as if typed in the transcript: speakers.ts) or reject it. Nothing a
 * reader suggests is shown to anyone but admins until an admin accepts it, and only voices still called "Speaker N" can be suggested for.
 */
import { randomUUID } from "node:crypto";
import type { DB } from "./db.js";

export type SuggestionStatus = "open" | "accepted" | "rejected";
const MAX_NAME = 60, MAX_NOTE = 300, MAX_PER_VOICE = 30, MAX_PER_RECORDING = 300;

export class SuggestionError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

/** A voice the transcriber could not name: "Speaker 4". A name added by hand, or a Zoom participant's, is already identified. */
export const isUnnamedLabel = (label: string): boolean => /^Speaker \d{1,3}$/.test(label);

export function cleanSuggestedName(v: unknown): string {
  const t = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  if (!t) throw new SuggestionError("please type a name");
  if (t.length < 2) throw new SuggestionError("that name is too short");
  if (t.length > MAX_NAME) throw new SuggestionError(`a name is at most ${MAX_NAME} characters`);
  if (/[<>&\u0000-\u001f\u007f]/.test(t)) throw new SuggestionError("a name can't contain < > & or control characters");
  if (isUnnamedLabel(t)) throw new SuggestionError("that is the label the voice has now: please suggest a person's name");
  return t;
}
function cleanNote(v: unknown): string {
  const t = typeof v === "string" ? v.replace(/\s+/g, " ").replace(/[\u0000-\u001f\u007f]/g, "").trim() : "";
  if (t.length > MAX_NOTE) throw new SuggestionError(`please keep the note under ${MAX_NOTE} characters`);
  return t;
}

export interface Suggestion { id: string; recSlug: string; meetingSlug: string; meetingTitle: string; label: string; name: string; note: string; byAccount: boolean; status: SuggestionStatus; createdAt: string }
interface Row { id: string; rec_slug: string; meeting_slug: string; meeting_title: string; label: string; name: string; note: string; user_id: string | null; status: string; resolved_by: string | null; resolved_at: string | null; created_at: string }
const view = (r: Row): Suggestion => ({ id: r.id, recSlug: r.rec_slug, meetingSlug: r.meeting_slug, meetingTitle: r.meeting_title, label: r.label, name: r.name, note: r.note, byAccount: !!r.user_id, status: r.status as SuggestionStatus, createdAt: r.created_at });
const key = (n: string) => n.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export class Suggestions {
  constructor(private readonly db: DB) {}

  create(i: { recSlug: string; meetingSlug: string; meetingTitle: string; label: string; name: unknown; note: unknown; userId: string | null }): { duplicate: boolean } {
    const name = cleanSuggestedName(i.name), note = cleanNote(i.note);
    const same = (this.db.prepare("SELECT name, user_id FROM speaker_suggestions WHERE rec_slug = ? AND label = ? AND status = 'open'").all(i.recSlug, i.label) as { name: string; user_id: string | null }[]);
    if (i.userId && same.some((r) => r.user_id === i.userId && key(r.name) === key(name))) return { duplicate: true };
    if (same.length >= MAX_PER_VOICE) return { duplicate: true };
    if ((this.db.prepare("SELECT COUNT(*) n FROM speaker_suggestions WHERE rec_slug = ? AND status = 'open'").get(i.recSlug) as { n: number }).n >= MAX_PER_RECORDING) throw new SuggestionError("this meeting has a lot of suggestions waiting already: thank you, an admin will get to them", 429);
    this.db.prepare("INSERT INTO speaker_suggestions (id, rec_slug, meeting_slug, meeting_title, label, name, note, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(randomUUID(), i.recSlug, i.meetingSlug, i.meetingTitle.slice(0, 200), i.label, name, note, i.userId, new Date().toISOString());
    return { duplicate: false };
  }

  get(id: string): Suggestion | undefined {
    const r = this.db.prepare("SELECT * FROM speaker_suggestions WHERE id = ?").get(id) as Row | undefined;
    return r ? view(r) : undefined;
  }

  countOpen(): number { return (this.db.prepare("SELECT COUNT(*) n FROM speaker_suggestions WHERE status = 'open'").get() as { n: number }).n; }

  /** Open suggestions, grouped by voice: for each voice the names suggested, the most-suggested first, with how many readers said each. */
  openByVoice(): { recSlug: string; meetingSlug: string; meetingTitle: string; label: string; names: { name: string; count: number; id: string; notes: string[]; byAccount: number }[] }[] {
    const rows = (this.db.prepare("SELECT * FROM speaker_suggestions WHERE status = 'open' ORDER BY rec_slug, label, created_at").all() as unknown as Row[]).map(view);
    const voices = new Map<string, { recSlug: string; meetingSlug: string; meetingTitle: string; label: string; by: Map<string, { name: string; count: number; id: string; notes: string[]; byAccount: number }> }>();
    for (const s of rows) {
      const v = voices.get(`${s.recSlug}|${s.label}`) ?? { recSlug: s.recSlug, meetingSlug: s.meetingSlug, meetingTitle: s.meetingTitle, label: s.label, by: new Map() };
      voices.set(`${s.recSlug}|${s.label}`, v);
      const n = v.by.get(key(s.name)) ?? { name: s.name, count: 0, id: s.id, notes: [], byAccount: 0 };
      n.count++; if (s.byAccount) n.byAccount++; if (s.note) n.notes.push(s.note);
      v.by.set(key(s.name), n);
    }
    return [...voices.values()].map((v) => ({ recSlug: v.recSlug, meetingSlug: v.meetingSlug, meetingTitle: v.meetingTitle, label: v.label, names: [...v.by.values()].sort((a, b) => b.count - a.count) }))
      .sort((a, b) => b.names.reduce((n, x) => n + x.count, 0) - a.names.reduce((n, x) => n + x.count, 0));
  }

  /** Accept a name for the voice `id` is about: it and every open suggestion of the same name are accepted, the voice's other open suggestions rejected. */
  accept(id: string, by: string): { suggestion: Suggestion; accepted: number; rejected: number } {
    const s = this.get(id);
    if (!s) throw new SuggestionError("no such suggestion", 404);
    if (s.status !== "open") throw new SuggestionError("that suggestion has been dealt with already", 409);
    const at = new Date().toISOString();
    const open = (this.db.prepare("SELECT * FROM speaker_suggestions WHERE rec_slug = ? AND label = ? AND status = 'open'").all(s.recSlug, s.label) as unknown as Row[]);
    let accepted = 0, rejected = 0;
    for (const r of open) {
      const win = key(r.name) === key(s.name);
      this.db.prepare("UPDATE speaker_suggestions SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ?").run(win ? "accepted" : "rejected", by, at, r.id);
      if (win) accepted++; else rejected++;
    }
    return { suggestion: s, accepted, rejected };
  }

  /** Reject one name for a voice (every open suggestion of that name). */
  reject(id: string, by: string): number {
    const s = this.get(id);
    if (!s) throw new SuggestionError("no such suggestion", 404);
    if (s.status !== "open") throw new SuggestionError("that suggestion has been dealt with already", 409);
    let n = 0;
    for (const r of this.db.prepare("SELECT id, name FROM speaker_suggestions WHERE rec_slug = ? AND label = ? AND status = 'open'").all(s.recSlug, s.label) as { id: string; name: string }[]) {
      if (key(r.name) !== key(s.name)) continue;
      this.db.prepare("UPDATE speaker_suggestions SET status = 'rejected', resolved_by = ?, resolved_at = ? WHERE id = ?").run(by, new Date().toISOString(), r.id);
      n++;
    }
    return n;
  }
}
