/**
 * Word corrections per municipality (migration 25 `word_corrections`): "Lankford" -> "Langford" wherever the transcriber got a
 * word wrong the same way again and again. Like speaker names and line edits (speakers.ts, edits.ts) they are APPLIED WHEN SERVING and
 * never written into the transcriber's files: the page, search, the MCP tools and the downloads (JSON, text, VTT, SRT) take them, a
 * re-run of the transcriber loses nothing, and removing a rule puts the words back.
 *
 * A rule matches whole words only (never part of a longer word), ignores case, may be several words ("Lank ford"), and keeps its
 * possessive ("Lankford's" -> "Langford's"). A match written in capitals gets the replacement in capitals; any other match gets the
 * replacement as typed. One pass: a replacement is never matched again, so rules cannot chain or loop. Speaker names and labels are
 * left alone: a real person may be called Lankford.
 *
 * `scope` is the municipality, the feed's slug prefix (the same scope the taught voices use), so a rule for one city never touches another's.
 */
import { randomUUID } from "node:crypto";
import type { DB } from "./db.js";
import type { NameKind } from "./speakers.js";

export class CorrectionError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export interface Rule { id: string; scope: string; from: string; to: string; createdAt: string; by: string | null }

/** What serving applies for one municipality. `key` and `stamp` change when its rules do (cache keys, search re-indexing). */
export interface WordFix { key: string; stamp: number; text: (s: string) => string }

const MAX_RULES = 300, MAX_LEN = 60;
const SCOPE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const letters = "\\p{L}\\p{N}_";

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const lower = (s: string) => squash(s).toLowerCase();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A tidy phrase or a sentence saying why not. */
export function cleanPhrase(v: unknown, what: string): string {
  if (typeof v !== "string") throw new CorrectionError(`${what} must be text`);
  const t = squash(v);
  if (!t) throw new CorrectionError(`${what} is empty`);
  if (t.length > MAX_LEN) throw new CorrectionError(`${what} is over ${MAX_LEN} characters`);
  if (/[\u0000-\u001f\u007f<>&]/.test(t)) throw new CorrectionError(`${what} can't contain < > & or control characters`);
  return t;
}

/** Turn a list of rules into the function that applies them (all at once, longest phrase first). Null when there are none. */
export function compileRules(rules: Pick<Rule, "from" | "to">[]): ((s: string) => string) | null {
  if (!rules.length) return null;
  const to = new Map(rules.map((r) => [lower(r.from), squash(r.to)]));
  const pats = [...to.keys()].sort((a, b) => b.length - a.length)
    .map((f) => f.split(" ").map(escapeRe).join("\\s+"));
  // Whole words only: not inside a longer word, but an apostrophe ending ("Lankford's") still counts as the end of the word.
  const re = new RegExp(`(?<![${letters}])(?:${pats.join("|")})(?![${letters}])`, "giu");
  return (s) => s.replace(re, (m) => {
    const r = to.get(lower(m));
    if (r === undefined) return m;
    return m.length > 1 && m === m.toUpperCase() && m !== m.toLowerCase() ? r.toUpperCase() : r;
  });
}

const hash = (s: string): number => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h; };

export class Corrections {
  private cache = new Map<string, WordFix | null>();

  constructor(private db: DB) {}

  list(scope?: string): Rule[] {
    const rows = (scope
      ? this.db.prepare("SELECT * FROM word_corrections WHERE scope = ? ORDER BY lower(from_text)").all(scope)
      : this.db.prepare("SELECT * FROM word_corrections ORDER BY scope, lower(from_text)").all()) as
      { id: string; scope: string; from_text: string; to_text: string; created_at: string; created_by: string | null }[];
    return rows.map((r) => ({ id: r.id, scope: r.scope, from: r.from_text, to: r.to_text, createdAt: r.created_at, by: r.created_by }));
  }

  add(scope: unknown, from: unknown, to: unknown, by: string | null, now = new Date()): Rule {
    if (typeof scope !== "string" || !SCOPE.test(scope)) throw new CorrectionError("choose a municipality");
    const f = cleanPhrase(from, "the word to replace"), t = cleanPhrase(to, "the replacement");
    if (!/[\p{L}\p{N}]/u.test(f)) throw new CorrectionError("the word to replace needs a letter or a number");
    if (f === t) throw new CorrectionError("the replacement is the same as the word to replace");
    if (this.list(scope).some((r) => lower(r.from) === lower(f))) throw new CorrectionError(`"${f}" already has a replacement here: remove it first`, 409);
    if ((this.db.prepare("SELECT COUNT(*) n FROM word_corrections WHERE scope = ?").get(scope) as { n: number }).n >= MAX_RULES) {
      throw new CorrectionError(`a municipality can have ${MAX_RULES} corrections`, 409);
    }
    const rule: Rule = { id: randomUUID(), scope, from: f, to: t, createdAt: now.toISOString(), by };
    this.db.prepare("INSERT INTO word_corrections (id, scope, from_text, to_text, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)")
      .run(rule.id, scope, f, t, rule.createdAt, by);
    this.cache.clear();
    return rule;
  }

  remove(id: string): Rule {
    const rule = this.list().find((r) => r.id === id);
    if (!rule) throw new CorrectionError("no such correction", 404);
    this.db.prepare("DELETE FROM word_corrections WHERE id = ?").run(id);
    this.cache.clear();
    return rule;
  }

  /** What to apply to a municipality's transcripts, or null when it has no corrections. */
  fixFor(scope: string | null | undefined): WordFix | null {
    if (!scope) return null;
    if (this.cache.has(scope)) return this.cache.get(scope) ?? null;
    const rules = this.list(scope);
    const text = compileRules(rules);
    const fix = text ? { key: `${scope}:${hash(JSON.stringify(rules.map((r) => [r.from, r.to])))}`, stamp: hash(JSON.stringify(rules.map((r) => [r.from, r.to]))) + 1, text } : null;
    this.cache.set(scope, fix);
    return fix;
  }
}

interface Seg { text?: string }

/** Segments with the corrections put in (the words only). */
export function fixSegments<T extends Seg>(segs: T[], fix: WordFix | null | undefined): T[] {
  if (!fix) return segs;
  return segs.map((s) => {
    if (typeof s.text !== "string") return s;
    const t = fix.text(s.text);
    return t === s.text ? s : { ...s, text: t };
  });
}

/** One of the readable files with the corrections put in; speaker labels and timings stay as they are. Unchanged without a fix. */
export function fixFile(kind: NameKind, text: string, fix: WordFix | null | undefined): string {
  if (!fix) return text;
  const f = fix.text;
  switch (kind) {
    case "json": {
      const t = JSON.parse(text) as { segments?: Seg[]; words_corrected?: boolean };
      const before = JSON.stringify(t.segments ?? []);
      t.segments = fixSegments(t.segments ?? [], fix);
      if (JSON.stringify(t.segments) !== before) t.words_corrected = true;
      return JSON.stringify(t, null, 1);
    }
    case "txt":
      // `[hh:mm:ss] Name:` headers are the speaker's; everything else is speech.
      return text.split("\n").map((l) => (/^\[\d\d:\d\d:\d\d\] .*:$/.test(l) ? l : f(l))).join("\n");
    case "vtt":
      return text.split("\n").map((l) => {
        if (!l || l.includes(" --> ") || /^(WEBVTT|NOTE|STYLE|REGION)\b/.test(l) || /^\d+$/.test(l)) return l;
        const v = /^(<v [^>]*>)(.*)$/.exec(l);
        return v ? v[1] + f(v[2]) : f(l);
      }).join("\n");
    case "srt": {
      // A cue is: number, timing, then speech lines; the first may begin with "Name: ".
      const out: string[] = [];
      let first = false;
      for (const l of text.split("\n")) {
        if (l.includes(" --> ")) { out.push(l); first = true; continue; }
        if (!l.trim()) { out.push(l); first = false; continue; }
        if (/^\d+$/.test(l) && !first) { out.push(l); continue; }
        if (first) {
          first = false;
          const m = /^([^:\n]{1,60}: )(.*)$/.exec(l);
          out.push(m ? m[1] + f(m[2]) : f(l));
        } else out.push(f(l));
      }
      return out.join("\n");
    }
  }
}
