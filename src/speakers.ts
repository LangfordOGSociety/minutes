/**
 * Speaker names, added by hand. The transcriber labels voices "Speaker 1",
 * "Speaker 2"... (and sometimes a Zoom name); an admin can say who they
 * are. The names live beside the recording in speaker-names.json (a map
 * from the transcriber's label to a name) and are APPLIED WHEN SERVING, not
 * written into the transcript files, so the originals stay as the
 * transcriber made them, a re-run of the transcriber loses nothing, and
 * undoing a name is deleting one line. Two labels given the same name are
 * merged (one person split into several voices).
 *
 * Applied to what people read: `<slug>.transcript.json` (segment `label`,
 * and `names_applied: true`), `<slug>.vtt` (`<v Label>`), `<slug>.srt`
 * (`Label: ` at the start of a cue's text) and `<slug>.txt` (the
 * `[hh:mm:ss] Label:` headers), anchored to where the transcriber puts
 * labels so a name that is also spoken in the talk isn't touched. The
 * search index is built from the named segments too (search.ts).
 */
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { applyEdits, readEdits, EDITS_FILE } from "./edits.js";
import { fixFile, type WordFix } from "./corrections.js";
import { LINES_FILE, applyLinesToCues, applyLinesToText, lineNameFor, readLines, type LineName } from "./lines.js";

export const NAMES_FILE = "speaker-names.json";
export type Names = Record<string, string>;
export type NameKind = "json" | "vtt" | "srt" | "txt";

/** Which readable transcript file this is, if it is one. */
export function kindOf(slug: string, file: string): NameKind | null {
  if (file === `${slug}.transcript.json`) return "json";
  if (file === `${slug}.vtt`) return "vtt";
  if (file === `${slug}.srt`) return "srt";
  if (file === `${slug}.txt`) return "txt";
  return null;
}

export function readNames(dir: string): Names {
  try {
    const raw = JSON.parse(readFileSync(path.join(dir, NAMES_FILE), "utf8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([k, v]) => typeof v === "string" && v.trim() && k).map(([k, v]) => [k, String(v)]));
  } catch { return {}; }
}

export function writeNames(dir: string, names: Names): void {
  const f = path.join(dir, NAMES_FILE), tmp = `${f}.tmp`;
  writeFileSync(tmp, JSON.stringify(names, null, 1));
  renameSync(tmp, f);
}

// --- names found automatically (autoname.ts): a voice that matches a taught person closely. Kept apart from the names an admin typed, so
// they can be told apart (the page marks them) and never become "typed" names by accident: an admin confirms one, which copies it into
// speaker-names.json, or rejects it, which remembers not to offer that name for that voice again. A typed name always wins.
export const AUTO_FILE = "speaker-auto.json";
export interface AutoName { name: string; score: number; at: string }
export interface Auto { names: Record<string, AutoName>; rejected: Record<string, string[]> }

export function readAuto(dir: string): Auto {
  const none: Auto = { names: {}, rejected: {} };
  try {
    const raw = JSON.parse(readFileSync(path.join(dir, AUTO_FILE), "utf8")) as Partial<Auto> | null;
    if (!raw || typeof raw !== "object") return none;
    const names: Record<string, AutoName> = {}, rejected: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(raw.names ?? {})) if (k && v && typeof v.name === "string" && v.name.trim()) names[k] = { name: v.name, score: Number(v.score) || 0, at: String(v.at ?? "") };
    for (const [k, v] of Object.entries(raw.rejected ?? {})) if (k && Array.isArray(v)) rejected[k] = v.filter((x) => typeof x === "string");
    return { names, rejected };
  } catch { return none; }
}

export function writeAuto(dir: string, auto: Auto): void {
  const f = path.join(dir, AUTO_FILE), tmp = `${f}.tmp`;
  if (!Object.keys(auto.names).length && !Object.keys(auto.rejected).length) { rmSync(f, { force: true }); return; }
  writeFileSync(tmp, JSON.stringify(auto, null, 1));
  renameSync(tmp, f);
}

/** The names as served: the automatic ones, under the ones typed by hand. `auto` is the labels whose shown name is an automatic one. */
export function appliedNames(dir: string): { names: Names; auto: Set<string> } {
  const typed = readNames(dir), found = readAuto(dir).names;
  const names: Names = {}, auto = new Set<string>();
  for (const [l, a] of Object.entries(found)) if (!typed[l]) { names[l] = a.name; auto.add(l); }
  return { names: { ...names, ...typed }, auto };
}

export class NamesError extends Error {}

/** One tidy person's name, or a NamesError saying why not. */
export function cleanPersonName(v: unknown): string {
  if (typeof v !== "string") throw new NamesError("the name must be text");
  const name = v.replace(/\s+/g, " ").trim();
  if (!name) throw new NamesError("the name is empty");
  if (name.length > 60) throw new NamesError("the name is over 60 characters");
  if (/[<>&\u0000-\u001f\u007f]/.test(name)) throw new NamesError("the name can't contain < > & or control characters");
  return name;
}

/** A names map from what an admin sent: only labels the transcript has, tidy values; an empty value removes a name. */
export function cleanNames(input: unknown, validLabels: Set<string>): Names {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new NamesError("names must be an object of label: name");
  const out: Names = {};
  for (const [label, v] of Object.entries(input as Record<string, unknown>)) {
    if (!validLabels.has(label)) throw new NamesError(`"${label.slice(0, 40)}" isn't a speaker in this transcript`);
    if (v === null || v === undefined || v === "") continue;
    if (typeof v !== "string") throw new NamesError(`the name for ${label} must be text`);
    const name = v.replace(/\s+/g, " ").trim();
    if (!name) continue;
    if (name.length > 60) throw new NamesError(`the name for ${label} is over 60 characters`);
    if (/[<>&\u0000-\u001f\u007f]/.test(name)) throw new NamesError(`the name for ${label} can't contain < > & or control characters`);
    out[label] = name;
  }
  return out;
}

interface Seg { start?: number; end?: number; text?: string; label?: string; zoom_speaker?: string }
const labelOf = (s: Seg) => String(s.label || s.zoom_speaker || "");

/** The labels in a transcript, in order of first appearance, with how much each speaks and a first line. */
export function labelsOf(transcript: unknown): { label: string; segments: number; seconds: number; first: { t: number; text: string } }[] {
  const segs = ((transcript as { segments?: Seg[] } | null)?.segments ?? []).filter((s) => Number.isFinite(Number(s.start)));
  const by = new Map<string, { label: string; segments: number; seconds: number; first: { t: number; text: string } }>();
  for (const s of segs) {
    const label = labelOf(s);
    if (!label) continue;
    const e = by.get(label) ?? { label, segments: 0, seconds: 0, first: { t: Number(s.start), text: String(s.text ?? "").trim().slice(0, 140) } };
    e.segments++;
    e.seconds += Math.max(0, Number(s.end) - Number(s.start)) || 0;
    by.set(label, e);
  }
  return [...by.values()].map((e) => ({ ...e, seconds: Math.round(e.seconds) }));
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One of the readable files with the names put in (the voices' names, then the single lines' own). Unchanged when there are none. */
export function applyNames(kind: NameKind, text: string, names: Names, lines: LineName[] = [], auto?: Set<string>): string {
  const keys = Object.keys(names).sort((a, b) => b.length - a.length);
  if (!keys.length && !lines.length) return text;
  const voice = (l: string) => names[l] ?? l;
  if (kind === "json") {
    const t = JSON.parse(text) as { segments?: Seg[]; names_applied?: boolean; names_auto?: boolean };
    let any = false;
    for (const s of t.segments ?? []) {
      const was = labelOf(s), own = lineNameFor(lines, s.start, was), n = own ?? names[was];
      if (n) {
        s.label = n; any = true;
        if (!own && auto?.has(was)) { (s as Seg & { auto?: boolean }).auto = true; t.names_auto = true; }
      }
    }
    if (any) t.names_applied = true;
    return JSON.stringify(t, null, 1);
  }
  let out = text;
  if (keys.length) {
    const alt = keys.map(esc).join("|");
    const swap = (m: string) => names[m] ?? m;
    switch (kind) {
      case "vtt": out = out.replace(new RegExp(`^<v (${alt})>`, "gm"), (_m, l: string) => `<v ${swap(l)}>`); break;
      case "srt": out = out.replace(new RegExp(`^(${alt}): `, "gm"), (_m, l: string) => `${swap(l)}: `); break;
      case "txt": out = out.replace(new RegExp(`^(\\[\\d\\d:\\d\\d:\\d\\d\\] )(${alt}):$`, "gm"), (_m, t: string, l: string) => `${t}${swap(l)}:`); break;
    }
  }
  return kind === "txt" ? applyLinesToText(out, lines, voice) : applyLinesToCues(kind, out, lines, voice);
}

/** Segments with names put in, for the search index. */
export function nameSegments<T extends Seg>(segs: T[], names: Names, lines: LineName[] = []): T[] {
  if (!Object.keys(names).length && !lines.length) return segs;
  return segs.map((s) => { const n = lineNameFor(lines, s.start, labelOf(s)) ?? names[labelOf(s)]; return n ? { ...s, label: n } : s; });
}

/** Read and apply for one file (speaker names, then corrected words, then the municipality's word corrections); null if there's nothing to apply (serve the file itself). */
export function namedFile(dir: string, slug: string, file: string, cache: Map<string, string>, fix?: WordFix | null): string | null {
  const kind = kindOf(slug, file);
  if (!kind) return null;
  const { names, auto } = appliedNames(dir), edits = readEdits(dir), lines = readLines(dir);
  if (!Object.keys(names).length && !edits.length && !lines.length && !fix) return null;
  const full = path.join(dir, file), nf = path.join(dir, NAMES_FILE), ef = path.join(dir, EDITS_FILE), lf = path.join(dir, LINES_FILE), af = path.join(dir, AUTO_FILE);
  if (!existsSync(full)) return null;
  const key = `${full}|${statKey(full)}|${statKey(nf)}|${statKey(ef)}|${statKey(lf)}|${statKey(af)}|${fix?.key ?? ""}`;
  let out = cache.get(key);
  if (out === undefined) {
    try { out = fixFile(kind, applyEdits(kind, applyNames(kind, readFileSync(full, "utf8"), names, lines, auto), edits), fix); } catch { return null; }
    if (cache.size > 24) cache.delete(cache.keys().next().value as string);
    cache.set(key, out);
  }
  return out;
}

function statKey(f: string): string { try { const s = statSync(f); return `${s.size}:${Math.round(s.mtimeMs)}`; } catch { return "0"; } }
