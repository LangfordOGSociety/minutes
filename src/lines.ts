/**
 * Speaker names for single lines. A voice's name (speakers.ts) covers every line the transcriber gave that voice, which is wrong when
 * diarization merged several people into one voice: renaming one line renamed them all. `<slug>/speaker-lines.json` holds the exceptions,
 * `[{start, end, was, name}]`: the line that starts at `start` and was the voice `was` is `name`, whatever its voice is called. Like names
 * and word corrections they are APPLIED WHEN SERVING and never written into the transcriber's files; a line whose `was` no longer matches
 * (the transcript was made again) is ignored, so an exception never lands on a different speaker. A line's own name wins over its voice's.
 *
 * JSON (the page, search, MCP, API) and the subtitle files take them per line; the text file only where the line starts a turn (its
 * headers are per turn, not per line).
 */
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { NameKind } from "./speakers.js";

export const LINES_FILE = "speaker-lines.json";
export interface LineName { start: number; end: number; was: string; name: string; by?: string; at?: string }

export function readLines(dir: string): LineName[] {
  try {
    const raw = JSON.parse(readFileSync(path.join(dir, LINES_FILE), "utf8")) as { lines?: unknown };
    if (!Array.isArray(raw.lines)) return [];
    return raw.lines.filter((l): l is LineName => !!l && typeof (l as LineName).start === "number" && typeof (l as LineName).end === "number"
      && typeof (l as LineName).was === "string" && typeof (l as LineName).name === "string" && !!(l as LineName).name);
  } catch { return []; }
}

export function writeLines(dir: string, lines: LineName[]): void {
  const f = path.join(dir, LINES_FILE), tmp = `${f}.tmp`;
  writeFileSync(tmp, JSON.stringify({ lines }, null, 1));
  renameSync(tmp, f);
}

const same = (a: number, b: number) => Math.abs(a - b) < 0.01;

/** Add or replace the name of the line starting at `start`. */
export function setLine(dir: string, l: LineName): void {
  writeLines(dir, [...readLines(dir).filter((x) => !same(x.start, l.start)), l].sort((a, b) => a.start - b.start));
}

/** Name (or, with names cleared, un-name) several lines in one write. */
export function setLinesMany(dir: string, set: LineName[], clear: number[]): void {
  const keep = readLines(dir).filter((x) => !set.some((l) => same(l.start, x.start)) && !clear.some((c) => same(c, x.start)));
  writeLines(dir, [...keep, ...set].sort((a, b) => a.start - b.start));
}

/** Remove the name of the line starting at `start`; whether there was one. */
export function clearLine(dir: string, start: number): boolean {
  const all = readLines(dir), rest = all.filter((x) => !same(x.start, start));
  if (rest.length === all.length) return false;
  writeLines(dir, rest);
  return true;
}

export const linesStamp = (dir: string): number => {
  const f = path.join(dir, LINES_FILE);
  return existsSync(f) ? Math.round(statSync(f).mtimeMs) : 0;
};

/** The line's own name, if it has one: matched by start time AND the voice it was. */
export function lineNameFor(lines: LineName[], start: unknown, was: string): string | undefined {
  if (!lines.length || typeof start !== "number") return undefined;
  return lines.find((l) => same(l.start, start) && l.was === was)?.name;
}

const tc = (h: string, m: string, s: string, ms: string) => Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;

/**
 * Subtitle files with the line names put in. Run AFTER the voice names: a cue that starts inside an overridden line and still carries
 * that line's voice (by its name, or the transcriber's label) gets the line's name.
 */
export function applyLinesToCues(kind: "vtt" | "srt", text: string, lines: LineName[], voiceName: (label: string) => string): string {
  if (!lines.length) return text;
  const out = text.split("\n");
  for (let i = 0; i + 1 < out.length; i++) {
    const m = /^(\d\d):(\d\d):(\d\d)[.,](\d\d\d) --> /.exec(out[i]);
    if (!m) continue;
    const t = tc(m[1], m[2], m[3], m[4]), body = out[i + 1];
    const hit = lines.find((l) => t >= l.start - 0.01 && t <= l.end + 0.01 && (kind === "vtt" ? body.startsWith(`<v ${voiceName(l.was)}>`) : body.startsWith(`${voiceName(l.was)}: `)));
    if (!hit) continue;
    out[i + 1] = kind === "vtt" ? `<v ${hit.name}>${body.slice(`<v ${voiceName(hit.was)}>`.length)}` : `${hit.name}: ${body.slice(`${voiceName(hit.was)}: `.length)}`;
  }
  return out.join("\n");
}

/** The text file with the line names put in, where a line starts a turn (a `[hh:mm:ss] Label:` header at its second). */
export function applyLinesToText(text: string, lines: LineName[], voiceName: (label: string) => string): string {
  if (!lines.length) return text;
  const hms = (s: number) => { const t = Math.floor(s + 0.0005); return `[${String(Math.floor(t / 3600)).padStart(2, "0")}:${String(Math.floor(t / 60) % 60).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}] `; };
  return text.split("\n").map((l) => {
    const hit = lines.find((x) => l === `${hms(x.start)}${voiceName(x.was)}:`);
    return hit ? `${hms(hit.start)}${hit.name}:` : l;
  }).join("\n");
}

export type { NameKind };
