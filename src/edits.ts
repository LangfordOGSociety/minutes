/**
 * Corrections to a transcript's words, made by an admin after a reader's report (flags.ts). Like speaker names (speakers.ts) they are
 * APPLIED WHEN SERVING and never written into the transcriber's files, so a re-run of the transcriber loses nothing and undoing one is
 * deleting an entry. `<slug>/transcript-edits.json` is a list of {start, was, text}: the segment that starts at `start` and said `was`
 * now says `text`. An edit whose `was` no longer matches (the transcript was made again) is ignored, so a correction never lands on
 * different words.
 *
 * The transcript's JSON (the page's panel, search, the API) takes the corrected segment text. The text file takes it line for line.
 * The subtitle files (VTT, SRT) are cut into cues by length, so a segment's words are replaced only when they appear unbroken in one
 * cue, and left as they were when a cue boundary falls inside them.
 */
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { NameKind } from "./speakers.js";

export const EDITS_FILE = "transcript-edits.json";
export interface Edit { start: number; was: string; text: string; by?: string; at?: string }

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

export function readEdits(dir: string): Edit[] {
  try {
    const raw = JSON.parse(readFileSync(path.join(dir, EDITS_FILE), "utf8")) as { edits?: unknown };
    if (!Array.isArray(raw.edits)) return [];
    return raw.edits.filter((e): e is Edit => !!e && typeof (e as Edit).start === "number" && typeof (e as Edit).was === "string" && typeof (e as Edit).text === "string");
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

interface Seg { start?: number; text?: string; edited?: boolean }

/** Segments with the corrections put in (the words only; everything else on a segment stays). */
export function editSegments<T extends Seg>(segs: T[], edits: Edit[]): T[] {
  if (!edits.length) return segs;
  return segs.map((s) => {
    const e = typeof s.start === "number" ? edits.find((x) => Math.abs(x.start - (s.start as number)) < 0.01 && norm(x.was) === norm(s.text ?? "")) : undefined;
    return e ? { ...s, text: (s.text ?? "").startsWith(" ") ? ` ${e.text}` : e.text, edited: true } : s;
  });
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
      const by = new Map(edits.map((e) => [norm(e.was), e.text]));
      return text.split("\n").map((l) => by.get(norm(l)) ?? l).join("\n");
    }
    case "vtt": case "srt": {
      let out = text;
      for (const e of edits) {
        const was = vttEscape(e.was.trim());
        const at = was ? out.indexOf(was) : -1;
        if (at >= 0 && out.indexOf(was, at + 1) < 0) out = out.slice(0, at) + vttEscape(e.text) + out.slice(at + was.length);
      }
      return out;
    }
  }
}

export const editsStamp = (dir: string): number => {
  const f = path.join(dir, EDITS_FILE);
  return existsSync(f) ? Math.round(statSync(f).mtimeMs) : 0;
};
