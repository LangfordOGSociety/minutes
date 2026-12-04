/**
 * Corrections to a transcript's words, made by an admin after a reader's report (flags.ts). Like speaker names (speakers.ts) they are
 * APPLIED WHEN SERVING and never written into the transcriber's files, so a re-run of the transcriber loses nothing and undoing one is
 * deleting an entry. `<slug>/transcript-edits.json` is a list of {start, was, text}: the segment that starts at `start` and said `was`
 * now says `text`. An edit whose `was` no longer matches (the transcript was made again) is ignored, so a correction never lands on
 * different words.
 *
 * An edit can also DROP a line (`drop`, with its own text empty): "Replace with one line" in the page's bulk editor gives the first of
 * several selected lines the new words (and `end`, the last dropped line's end, so it covers them) and drops the rest. Undoing either is
 * deleting the entry (Restore original words).
 *
 * The transcript's JSON (the page's panel, search, the API) takes the corrected segment text. The text file takes it line for line.
 * The subtitle files (VTT, SRT) are cut into cues by length, so a segment's words are replaced only when they appear unbroken in one
 * cue, and left as they were when a cue boundary falls inside them.
 */
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { NameKind } from "./speakers.js";

export const EDITS_FILE = "transcript-edits.json";
export interface Edit { start: number; was: string; text: string; drop?: boolean; end?: number; by?: string; at?: string }

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

export function readEdits(dir: string): Edit[] {
  try {
    const raw = JSON.parse(readFileSync(path.join(dir, EDITS_FILE), "utf8")) as { edits?: unknown };
    if (!Array.isArray(raw.edits)) return [];
    return raw.edits.filter((e): e is Edit => !!e && typeof (e as Edit).start === "number" && typeof (e as Edit).was === "string" && typeof (e as Edit).text === "string"
      && (!!(e as Edit).text || (e as Edit).drop === true));
  } catch { return []; }
}

export function writeEdits(dir: string, edits: Edit[]): void {
  const f = path.join(dir, EDITS_FILE), tmp = `${f}.tmp`;
  writeFileSync(tmp, JSON.stringify({ edits }, null, 1));
  renameSync(tmp, f);
}

/** Add or replace the correction of the segment starting at `start`. */
export function addEdit(dir: string, edit: Edit): void {
  writeEdits(dir, [...readEdits(dir).filter((e) => Math.abs(e.start - edit.start) >= 0.01), edit].sort((a, b) => a.start - b.start));
}

/** Add or replace the corrections of several lines at once (one write). */
export function addEdits(dir: string, add: Edit[]): void {
  const keep = readEdits(dir).filter((e) => !add.some((a) => Math.abs(a.start - e.start) < 0.01));
  writeEdits(dir, [...keep, ...add].sort((a, b) => a.start - b.start));
}

/** Take the corrections of the lines starting at `starts` away (their original words and lines are back); how many there were. */
export function clearEdits(dir: string, starts: number[]): number {
  const all = readEdits(dir), rest = all.filter((e) => !starts.some((s) => Math.abs(s - e.start) < 0.01));
  if (rest.length !== all.length) writeEdits(dir, rest);
  return all.length - rest.length;
}

export class EditError extends Error {}

/** A tidy corrected line, or a sentence saying why not. */
export function cleanText(v: unknown): string {
  if (typeof v !== "string") throw new EditError("the corrected text must be text");
  const t = v.replace(/\s+/g, " ").trim();
  if (!t) throw new EditError("the corrected text is empty");
  if (t.length > 1000) throw new EditError("the corrected text is over 1000 characters");
  if (/[\u0000-\u001f\u007f]/.test(t)) throw new EditError("the corrected text can't contain control characters");
  return t;
}

interface Seg { start?: number; end?: number; text?: string; edited?: boolean }

const editOf = (edits: Edit[], s: Seg): Edit | undefined =>
  typeof s.start === "number" ? edits.find((x) => Math.abs(x.start - (s.start as number)) < 0.01 && norm(x.was) === norm(s.text ?? "")) : undefined;

/** Segments with the corrections put in (the words only; everything else on a segment stays) and the dropped lines left out. */
export function editSegments<T extends Seg>(segs: T[], edits: Edit[]): T[] {
  if (!edits.length) return segs;
  const out: T[] = [];
  for (const s of segs) {
    const e = editOf(edits, s);
    if (!e) { out.push(s); continue; }
    if (e.drop) continue;
    const longer = typeof e.end === "number" && typeof s.end === "number" && e.end > s.end ? { end: e.end } : {};
    out.push({ ...s, ...longer, text: (s.text ?? "").startsWith(" ") ? ` ${e.text}` : e.text, edited: true });
  }
  return out;
}

const vttEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/-->/g, "->");

/** One of the readable files with the corrections put in. Unchanged when there are none. */
export function applyEdits(kind: NameKind, text: string, edits: Edit[]): string {
  if (!edits.length) return text;
  switch (kind) {
    case "json": {
      const t = JSON.parse(text) as { segments?: Seg[]; edits_applied?: boolean };
      const before = JSON.stringify(t.segments ?? []);
      t.segments = editSegments(t.segments ?? [], edits);
      if (JSON.stringify(t.segments) !== before) t.edits_applied = true;
      return JSON.stringify(t, null, 1);
    }
    case "txt": {
      const drops = edits.filter((e) => e.drop);
      const by = new Map(edits.filter((e) => !e.drop).map((e) => [norm(e.was), e.text]));
      // Drops first, on the words as written: a replaced line and a dropped one often say the same thing.
      const lines = drops.length ? dropFromText(text.split("\n"), drops) : text.split("\n");
      return lines.map((l) => by.get(norm(l)) ?? l).join("\n");
    }
    case "vtt": case "srt": {
      const drops = edits.filter((x) => x.drop);
      let out = drops.length ? dropCues(text, drops) : text;   // first, so a replaced line's words are unique again
      for (const e of edits.filter((x) => !x.drop)) {
        const was = vttEscape(e.was.trim());
        const at = was ? out.indexOf(was) : -1;
        if (at >= 0 && out.indexOf(was, at + 1) < 0) out = out.slice(0, at) + vttEscape(e.text) + out.slice(at + was.length);
      }
      return out;
    }
  }
}

const clock = (h: string, m: string, s: string, ms: string) => Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;

/** The text file without dropped lines. The file has a header per turn (`[hh:mm:ss] Name:`) and the lines of speech under it, none with
 *  its own time: a dropped line is the first line saying its words in the turn the line falls in (the last header at or before it). */
function dropFromText(lines: string[], drops: Edit[]): string[] {
  const head = (l: string): number | null => { const m = /^\[(\d\d):(\d\d):(\d\d)\] .*:$/.exec(l); return m ? clock(m[1], m[2], m[3], "0") : null; };
  const turns: { at: number; from: number }[] = [];
  lines.forEach((l, i) => { const t = head(l); if (t !== null) turns.push({ at: t, from: i }); });
  const gone = new Set<number>();
  for (const e of drops) {
    let k = -1;
    turns.forEach((t, n) => { if (t.at <= e.start + 1) k = n; });
    const lo = k >= 0 ? turns[k].from + 1 : 0, hi = k >= 0 && k + 1 < turns.length ? turns[k + 1].from : lines.length;
    for (let i = lo; i < hi; i++) { if (!gone.has(i) && norm(lines[i]) === norm(e.was)) { gone.add(i); break; } }
  }
  const out = lines.filter((_, i) => !gone.has(i));
  // A turn left with no lines loses its header (and the blank line after it).
  const clean: string[] = [];
  for (let i = 0; i < out.length; i++) {
    if (head(out[i]) !== null && (i + 1 >= out.length || out[i + 1].trim() === "" || head(out[i + 1]) !== null)) { if (out[i + 1]?.trim() === "") i++; continue; }
    clean.push(out[i]);
  }
  return clean;
}

/** VTT / SRT without the cues that hold only a dropped line's words (a line split over several cues is left as it was). */
function dropCues(text: string, drops: Edit[]): string {
  return text.split(/\n\n+/).filter((block) => {
    const ls = block.split("\n"), ti = ls.findIndex((l) => / --> /.test(l));
    if (ti < 0) return true;
    const m = /^(\d\d):(\d\d):(\d\d)[.,](\d\d\d) --> /.exec(ls[ti]);
    if (!m) return true;
    const at = clock(m[1], m[2], m[3], m[4]);
    const body = norm(ls.slice(ti + 1).join(" ").replace(/^<v [^>]*>/, "").replace(/^[^:]{1,60}: /, ""));
    return !drops.some((e) => at >= e.start - 0.05 && at <= (e.end ?? e.start) + 0.05 && body === norm(vttEscape(e.was)));
  }).join("\n\n") + (text.endsWith("\n") ? "\n" : "");
}

/** Segments as the page shows them: the lines an admin dropped left out (so an index into them matches the served transcript). */
export const shownSegments = <T extends Seg>(segs: T[], edits: Edit[]): T[] => segs.filter((s) => !editOf(edits, s)?.drop);

export const editsStamp = (dir: string): number => {
  const f = path.join(dir, EDITS_FILE);
  return existsSync(f) ? Math.round(statSync(f).mtimeMs) : 0;
};
