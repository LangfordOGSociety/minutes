/**
 * Taught voices: how the "Speaker 4" of a transcript becomes "Councillor Lee" without an admin typing it every meeting.
 *
 * An admin names a person for a municipality (`scope`, a feed's slug prefix like "saanich") and points at stretches of past
 * recordings where that person speaks (a time range, or "teach" on a voice of a transcript, which picks that voice's longest
 * turns). Each stretch is a SAMPLE. The server writes a request file (`<out>/.voices/todo/<id>.json`); the transcriber, which has
 * pyannote and the GPU, cuts the clip, turns it into an embedding (a fingerprint of how the voice sounds) and writes it back
 * (`.voices/done|failed/<id>.json`); `ingest()` stores it in `voice_samples`. Nothing here needs pyannote.
 *
 * MATCHING happens here, on demand: a transcript's `<slug>.embeddings.json` holds one embedding per voice it found; each is
 * compared (cosine) with the average embedding of every person taught for the recording's scope. A clear best match is a
 * SUGGESTION in the admin's Speakers panel (name, score), never applied by itself: names go on public transcripts only when an
 * admin saves them (speakers.ts). The thresholds are not calibrated on real councils yet: the score is shown so a person judges.
 *
 * Private data: embeddings are voice biometrics of named people. They stay in the database (and its backups), never in a public
 * file, the public model or an API response (`view()` leaves them out; a test greps for it).
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, renameSync } from "node:fs";
import path from "node:path";
import { tx, type DB } from "./db.js";
import { logger } from "./util.js";

const log = logger("voices");

export const MIN_CLIP_S = 3;
export const MAX_CLIP_S = 90;
const MAX_PEOPLE = 80;
const MAX_SAMPLES = 40;
const MAX_NAME = 60;

export class VoiceError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export interface VoiceSampleView {
  id: string;
  slug: string;
  start: number;
  end: number;
  status: "pending" | "ready" | "failed";
  error: string | null;
  speechSeconds: number | null;
  /** Cosine similarity to the person's other ready samples (null with fewer than two): a low one is a bad clip, remove it. */
  similarity: number | null;
  addedAt: string;
  /** "lines": made from lines an admin named one by one (kept in step with them); "hand": taught from a voice or a time range. */
  source: "lines" | "hand";
}
export interface VoicePersonView { id: string; scope: string; name: string; samples: VoiceSampleView[]; ready: number }

interface PersonRow { id: string; scope: string; name: string; created_at: string }
interface SampleRow { id: string; person_id: string; slug: string; start_s: number; end_s: number; status: string; error: string | null; embedding: string | null; speech_s: number | null; added_by: string | null; created_at: string }

// Measured on the Langford 2026-11-24 recording (13 voices, 4 clips, real pyannote): the same person scored 0.93-0.96, different
// people 0.01-0.47 (all 78 pairs of the transcript's own voices: median 0.16, max 0.47). So 0.6 to suggest, and nothing under 0.35
// is worth showing. One meeting: check against more before trusting a lower bar (one person on a room mic and on Zoom may score less).
export const MATCH_MIN = Number(process.env.VOICE_MATCH_MIN) || 0.6;
export const MATCH_MARGIN = Number(process.env.VOICE_MATCH_MARGIN) || 0.06;
export const MATCH_SHOW = 0.35;

// --- the maths, pure so a test can drive it ---

export function normalize(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((a, x) => a + x * x, 0));
  return n > 0 ? v.map((x) => x / n) : v;
}
export const cosine = (a: number[], b: number[]): number => a.length === b.length ? a.reduce((s, x, i) => s + x * b[i], 0) : 0;
/** The average direction of some embeddings (each normalized first, so a long loud clip doesn't outweigh the rest). */
export function centroid(list: number[][]): number[] {
  const first = list[0];
  if (!first) return [];
  const sum = new Array<number>(first.length).fill(0);
  for (const e of list) { const n = normalize(e); for (let i = 0; i < sum.length; i++) sum[i] += n[i] ?? 0; }
  return normalize(sum);
}

export interface Candidate { personId: string; name: string; score: number; samples: number }
export interface Matched { candidates: Candidate[]; /** the best one, when it is both close enough and clearly ahead of the next */ suggested: Candidate | null }

/** Compare one voice with each taught person: the three nearest, and the nearest when it clearly stands out. */
export function matchVoice(voice: number[], people: { id: string; name: string; embeddings: number[][] }[], min = MATCH_MIN, margin = MATCH_MARGIN): Matched {
  const v = normalize(voice);
  const scored: Candidate[] = people.filter((p) => p.embeddings.length).map((p) => ({ personId: p.id, name: p.name, score: Math.round(cosine(v, centroid(p.embeddings)) * 1000) / 1000, samples: p.embeddings.length }))
    .sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  const suggested = best && best.score >= min && (!next || best.score - next.score >= margin) ? best : null;
  return { candidates: scored.filter((c) => c.score >= MATCH_SHOW).slice(0, 3), suggested };
}

/** "90", "1:30" or "1:02:03" to seconds; null when it isn't one. */
export function parseTime(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v !== "string") return null;
  const m = /^\s*(?:(\d{1,3}):)?(\d{1,3}):(\d{1,2}(?:\.\d+)?)\s*$/.exec(v) ?? /^\s*()()(\d+(?:\.\d+)?)\s*$/.exec(v);
  if (!m) return null;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3]);
}

import { lineNameFor, type LineName } from "./lines.js";

interface Seg { start?: number; end?: number; label?: string; zoom_speaker?: string }

/** Up to `n` of a voice's longest uninterrupted stretches in a transcript: 6-40 s each, the best clips to learn it from. */
export function bestTurns(transcript: unknown, label: string, n = 3, lines: LineName[] = []): { start: number; end: number }[] {
  // A line an admin named on its own (lines.ts) isn't evidence for the voice's name: it may be someone the voice was merged with.
  const segs = ((transcript as { segments?: Seg[] } | null)?.segments ?? []).filter((s) => Number.isFinite(Number(s.start)) && Number.isFinite(Number(s.end)) && lineNameFor(lines, Number(s.start), String(s.label || s.zoom_speaker || "")) === undefined);
  const runs: { start: number; end: number }[] = [];
  let cur: { start: number; end: number } | null = null;
  for (const s of segs) {
    const l = String(s.label || s.zoom_speaker || "");
    if (l !== label) { if (cur) runs.push(cur); cur = null; continue; }
    if (cur && Number(s.start) - cur.end < 1.5) cur.end = Number(s.end);
    else { if (cur) runs.push(cur); cur = { start: Number(s.start), end: Number(s.end) }; }
  }
  if (cur) runs.push(cur);
  return runs.filter((r) => r.end - r.start >= 6)
    .sort((a, b) => (b.end - b.start) - (a.end - a.start)).slice(0, n)
    .map((r) => ({ start: Math.round(r.start * 10) / 10, end: Math.round(Math.min(r.end, r.start + 40) * 10) / 10 }))
    .sort((a, b) => a.start - b.start);
}

/** Up to `n` of the longest stretches of lines an admin named one by one (lines.ts) as `name`: 3-40 s each, clean samples out of a merged voice.
 *  `only` (segment start times) limits it to the lines an admin selected. */
export function lineTurns(transcript: unknown, lines: LineName[], name: string, n = 5, only?: Set<number>): { start: number; end: number }[] {
  const segs = ((transcript as { segments?: Seg[] } | null)?.segments ?? []).filter((s) => Number.isFinite(Number(s.start)) && Number.isFinite(Number(s.end)));
  const runs: { start: number; end: number }[] = [];
  let cur: { start: number; end: number } | null = null;
  for (const s of segs) {
    if ((only && !only.has(Number(s.start))) || (lineNameFor(lines, Number(s.start), String(s.label || s.zoom_speaker || "")) ?? "").toLowerCase() !== name.toLowerCase()) { if (cur) runs.push(cur); cur = null; continue; }
    if (cur && Number(s.start) - cur.end < 1.5) cur.end = Number(s.end);
    else { if (cur) runs.push(cur); cur = { start: Number(s.start), end: Number(s.end) }; }
  }
  if (cur) runs.push(cur);
  return runs.filter((r) => r.end - r.start >= MIN_CLIP_S)
    .sort((a, b) => (b.end - b.start) - (a.end - a.start)).slice(0, n)
    .map((r) => ({ start: Math.round(r.start * 10) / 10, end: Math.round(Math.min(r.end, r.start + 40) * 10) / 10 }))
    .sort((a, b) => a.start - b.start);
}

const cleanName = (v: unknown): string => {
  if (typeof v !== "string") throw new VoiceError("name must be text");
  const name = v.replace(/\s+/g, " ").trim();
  if (!name) throw new VoiceError("name is empty");
  if (name.length > MAX_NAME) throw new VoiceError(`a name is at most ${MAX_NAME} characters`);
  if (/[<>&\u0000-\u001f\u007f]/.test(name)) throw new VoiceError("a name can't contain < > & or control characters");
  return name;
};
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const SCOPE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const cleanScope = (v: unknown): string => {
  if (typeof v !== "string" || !SCOPE_RE.test(v)) throw new VoiceError("scope is the municipality's prefix, like saanich");
  return v;
};

export interface VoicesOpts {
  /** Where the recordings are (the `.voices` request folders live there, beside what the transcriber reads). */
  out: string;
  /** Has this recording a video the transcriber can read a clip from? */
  hasVideo: (slug: string) => boolean;
}

export class Voices {
  private readonly dir: string;
  constructor(private readonly db: DB, private readonly o: VoicesOpts) {
    this.dir = path.join(o.out, ".voices");
  }

  // --- the roster ---

  private people(scope?: string): PersonRow[] {
    return (scope ? this.db.prepare("SELECT * FROM voice_people WHERE scope = ? ORDER BY name").all(scope) : this.db.prepare("SELECT * FROM voice_people ORDER BY scope, name").all()) as unknown as PersonRow[];
  }
  private samplesOf(personId: string): SampleRow[] {
    return this.db.prepare("SELECT * FROM voice_samples WHERE person_id = ? ORDER BY created_at, rowid").all(personId) as unknown as SampleRow[];
  }
  private embeddingsOf(rows: SampleRow[]): number[][] {
    return rows.filter((r) => r.status === "ready" && r.embedding).map((r) => { try { return JSON.parse(r.embedding as string) as number[]; } catch { return []; } }).filter((e) => e.length);
  }

  /** The roster as the admin page shows it. Never an embedding. */
  list(scope?: string): VoicePersonView[] {
    return this.people(scope).map((p) => {
      const rows = this.samplesOf(p.id), embs = rows.map((r) => (r.status === "ready" && r.embedding ? this.parse(r.embedding) : null));
      const ready = embs.filter((e): e is number[] => !!e);
      const samples = rows.map((r, i): VoiceSampleView => {
        const mine = embs[i], others = embs.filter((e, j): e is number[] => !!e && j !== i);
        const similarity = mine && others.length ? Math.round(cosine(normalize(mine), centroid(others)) * 100) / 100 : null;
        return { id: r.id, slug: r.slug, start: r.start_s, end: r.end_s, status: r.status as VoiceSampleView["status"], error: r.error, speechSeconds: r.speech_s, similarity, addedAt: r.created_at, source: r.added_by === "auto:lines" ? "lines" : "hand" };
      });
      return { id: p.id, scope: p.scope, name: p.name, samples, ready: ready.length };
    });
  }
  private parse(s: string): number[] | null { try { const v = JSON.parse(s) as number[]; return Array.isArray(v) && v.length ? v : null; } catch { return null; } }

  get(id: string): VoicePersonView | undefined { return this.list().find((p) => p.id === id); }
  sample(id: string): { id: string; personId: string; slug: string } | undefined {
    const r = this.db.prepare("SELECT id, person_id, slug FROM voice_samples WHERE id = ?").get(id) as { id: string; person_id: string; slug: string } | undefined;
    return r ? { id: r.id, personId: r.person_id, slug: r.slug } : undefined;
  }

  /** The person with this name in this scope, made if there isn't one. */
  person(scope: unknown, name: unknown): VoicePersonView & { created: boolean } {
    const sc = cleanScope(scope), nm = cleanName(name);
    const have = this.db.prepare("SELECT * FROM voice_people WHERE scope = ? AND name = ?").get(sc, nm) as PersonRow | undefined;
    if (have) return { ...this.list(sc).find((p) => p.id === have.id)!, created: false };
    if ((this.db.prepare("SELECT COUNT(*) n FROM voice_people WHERE scope = ?").get(sc) as { n: number }).n >= MAX_PEOPLE) throw new VoiceError(`at most ${MAX_PEOPLE} people per municipality`);
    const id = randomUUID();
    this.db.prepare("INSERT INTO voice_people (id, scope, name, created_at) VALUES (?, ?, ?, ?)").run(id, sc, nm, new Date().toISOString());
    return { ...this.list(sc).find((p) => p.id === id)!, created: true };
  }

  removePerson(id: string): VoicePersonView {
    const p = this.get(id);
    if (!p) throw new VoiceError("no such person", 404);
    for (const s of p.samples) this.dropFiles(s.id);
    this.db.prepare("DELETE FROM voice_people WHERE id = ?").run(id);
    return p;
  }

  // --- samples ---

  /** Ask for one clip to be learned. The transcriber does the audio work; the row says `pending` until `ingest()` sees the result. */
  addSample(personId: string, slug: unknown, start: unknown, end: unknown, by: string | null): { id: string; start: number; end: number } {
    const p = this.get(personId);
    if (!p) throw new VoiceError("no such person", 404);
    if (typeof slug !== "string" || !SLUG.test(slug)) throw new VoiceError("pick a recording");
    if (!this.o.hasVideo(slug)) throw new VoiceError("that recording has no video to take a clip from", 404);
    const s = parseTime(start), e = parseTime(end);
    if (s === null || e === null || e <= s) throw new VoiceError("give a start and an end time (like 12:30 and 13:10), the end after the start");
    if (e - s < MIN_CLIP_S) throw new VoiceError(`a clip needs at least ${MIN_CLIP_S} seconds`);
    if (e - s > MAX_CLIP_S) throw new VoiceError(`a clip is at most ${MAX_CLIP_S} seconds: pick a stretch where only ${p.name} speaks`);
    if (p.samples.length >= MAX_SAMPLES) throw new VoiceError(`${p.name} already has ${MAX_SAMPLES} samples: remove a weak one first`);
    if (p.samples.some((x) => x.slug === slug && Math.min(x.end, e) - Math.max(x.start, s) > 0.5 * (e - s))) throw new VoiceError("that stretch is already a sample");
    const id = randomUUID();
    this.db.prepare("INSERT INTO voice_samples (id, person_id, slug, start_s, end_s, status, added_by, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)")
      .run(id, personId, slug, s, e, by, new Date().toISOString());
    const todo = path.join(this.dir, "todo");
    mkdirSync(todo, { recursive: true });
    const f = path.join(todo, `${id}.json`);
    writeFileSync(`${f}.tmp`, JSON.stringify({ id, slug, start: s, end: e }));
    renameSync(`${f}.tmp`, f);
    return { id, start: s, end: e };
  }

  /** The person with this name (ignoring case) in this scope, if one was taught. Never made. */
  find(scope: string, name: string): VoicePersonView | undefined {
    const key = name.replace(/\s+/g, " ").trim().toLowerCase();
    return this.list(scope).find((p) => p.name.toLowerCase() === key);
  }

  /**
   * Keep the samples made from lines an admin named one by one (added_by "auto:lines") in step with those lines: every name given to a line
   * trains that person, made in this scope if nobody has that name yet (the review page, /admin/training, is where a typo is taken out).
   * `runs` are the lineTurns now: a sample of this recording no longer inside any run goes (its line was renamed or cleared), a run no
   * sample covers is added, unless an admin took that stretch out of this person's training.
   */
  syncLineSamples(scope: string, name: string, slug: string, runs: { start: number; end: number }[]): { person: string | null; added: number; removed: number; created: boolean } {
    let p = this.find(scope, name), created = false;
    if (!p) {
      if (!runs.length || !this.o.hasVideo(slug)) return { person: null, added: 0, removed: 0, created: false };
      const made = this.person(scope, name);
      p = made; created = made.created;
    }
    const overlap = (a: { start: number; end: number }, b: { start: number; end: number }) => Math.min(a.end, b.end) - Math.max(a.start, b.start);
    let added = 0, removed = 0;
    const auto = this.db.prepare("SELECT id, start_s, end_s FROM voice_samples WHERE person_id = ? AND slug = ? AND added_by = 'auto:lines'").all(p.id, slug) as { id: string; start_s: number; end_s: number }[];
    for (const a of auto) {
      // Gone when no run is the same stretch any more: its lines were renamed, or the run grew or shrank (the new run is added below).
      if (!runs.some((r) => Math.abs(r.start - a.start_s) < 0.05 && Math.abs(r.end - a.end_s) < 0.05)) { this.removeSample(a.id); removed++; }
    }
    const skipped = this.db.prepare("SELECT start_s, end_s FROM voice_skipped WHERE person_id = ? AND slug = ?").all(p.id, slug) as { start_s: number; end_s: number }[];
    for (const r of runs) {
      if (skipped.some((k) => overlap({ start: k.start_s, end: k.end_s }, r) > 0.5 * (r.end - r.start))) continue;
      try { this.addSample(p.id, slug, r.start, r.end, "auto:lines"); added++; } catch (e) { if (!(e instanceof VoiceError)) throw e; }
    }
    return { person: p.name, added, removed, created };
  }

  /** Take a sample out of training from the review page. One made from named lines is remembered, so naming more lines doesn't bring it back. */
  excludeSample(id: string): { personId: string; slug: string } {
    const row = this.db.prepare("SELECT person_id, slug, start_s, end_s, added_by FROM voice_samples WHERE id = ?").get(id) as { person_id: string; slug: string; start_s: number; end_s: number; added_by: string | null } | undefined;
    if (!row) throw new VoiceError("no such sample", 404);
    if (row.added_by === "auto:lines") this.db.prepare("INSERT INTO voice_skipped (person_id, slug, start_s, end_s, created_at) VALUES (?, ?, ?, ?, ?)").run(row.person_id, row.slug, row.start_s, row.end_s, new Date().toISOString());
    return this.removeSample(id);
  }

  removeSample(id: string): { personId: string; slug: string } {
    const s = this.sample(id);
    if (!s) throw new VoiceError("no such sample", 404);
    this.db.prepare("DELETE FROM voice_samples WHERE id = ?").run(id);
    this.dropFiles(id);
    return s;
  }

  private dropFiles(id: string): void {
    for (const sub of ["todo", "done", "failed"]) rmSync(path.join(this.dir, sub, `${id}.json`), { force: true });
  }

  /** Take in what the transcriber wrote. Cheap when nothing is pending (one query). Returns how many samples changed. */
  ingest(): number {
    const pending = this.db.prepare("SELECT id FROM voice_samples WHERE status = 'pending'").all() as { id: string }[];
    let n = 0;
    for (const { id } of pending) {
      const done = path.join(this.dir, "done", `${id}.json`), failed = path.join(this.dir, "failed", `${id}.json`);
      try {
        if (existsSync(done)) {
          const r = JSON.parse(readFileSync(done, "utf8")) as { embedding?: unknown; speech_s?: unknown };
          const e = r.embedding;
          if (!Array.isArray(e) || e.length < 2 || e.length > 4096 || !e.every((x) => typeof x === "number" && Number.isFinite(x))) throw new Error("the transcriber's result isn't an embedding");
          this.db.prepare("UPDATE voice_samples SET status = 'ready', embedding = ?, speech_s = ?, error = NULL WHERE id = ?").run(JSON.stringify(e), typeof r.speech_s === "number" ? r.speech_s : null, id);
          rmSync(done, { force: true }); n++;
        } else if (existsSync(failed)) {
          const r = JSON.parse(readFileSync(failed, "utf8")) as { error?: unknown };
          this.db.prepare("UPDATE voice_samples SET status = 'failed', error = ? WHERE id = ?").run(String(r.error ?? "the transcriber couldn't use that clip").slice(0, 300), id);
          rmSync(failed, { force: true }); n++;
        }
      } catch (e) {
        log.warn(`sample ${id}: ${(e as Error).message}`);
        this.db.prepare("UPDATE voice_samples SET status = 'failed', error = ? WHERE id = ?").run(`couldn't read the result: ${(e as Error).message}`.slice(0, 300), id);
        n++;
      }
    }
    return n;
  }

  /** Is anything waiting for the transcriber? */
  pending(): number { return (this.db.prepare("SELECT COUNT(*) n FROM voice_samples WHERE status = 'pending'").get() as { n: number }).n; }

  // --- matching ---

  /**
   * For a recording of `scope`: each of its transcript's labels (as shown, "Speaker 4") with the nearest taught people.
   * `available` says whether the transcript kept its voices' embeddings at all (older ones did not: transcribe again).
   */
  suggest(scope: string, dir: string, slug: string): { available: boolean; reason?: string; byLabel: Record<string, Matched> } {
    const people = this.people(scope).map((p) => ({ id: p.id, name: p.name, embeddings: this.embeddingsOf(this.samplesOf(p.id)) })).filter((p) => p.embeddings.length);
    const ef = path.join(dir, `${slug}.embeddings.json`);
    if (!existsSync(ef)) return { available: false, reason: "this transcript was made before voices were kept; transcribe it again to match voices", byLabel: {} };
    if (!people.length) return { available: true, reason: "nobody is taught for this municipality yet", byLabel: {} };
    let voices: Record<string, number[]> = {}, labels: Record<string, string> = {};
    try {
      voices = (JSON.parse(readFileSync(ef, "utf8")) as { embeddings?: Record<string, number[]> }).embeddings ?? {};
      labels = (JSON.parse(readFileSync(path.join(dir, `${slug}.transcript.json`), "utf8")) as { diarization?: { labels?: Record<string, string> } }).diarization?.labels ?? {};
    } catch { return { available: false, reason: "this recording's voices can't be read", byLabel: {} }; }
    const byLabel: Record<string, Matched> = {};
    for (const [raw, emb] of Object.entries(voices)) {
      const label = labels[raw];
      if (label && Array.isArray(emb)) byLabel[label] = matchVoice(emb, people);
    }
    return { available: true, byLabel };
  }

  /** Changes whenever the roster or its samples do, so a pass that matched voices against it knows when to look again. */
  stamp(scope: string): string {
    const r = this.db.prepare("SELECT COUNT(*) n, COALESCE(SUM(s.status = 'ready'), 0) r, COALESCE(MAX(s.created_at), '') m FROM voice_samples s JOIN voice_people p ON p.id = s.person_id WHERE p.scope = ?").get(scope) as { n: number; r: number; m: string };
    return `${r.n}|${r.r}|${r.m}|${(this.db.prepare("SELECT COUNT(*) n FROM voice_people WHERE scope = ?").get(scope) as { n: number }).n}`;
  }

  /** Make sure tx is used for multi-step writes by callers. */
  tx<T>(fn: () => T): T { return tx(this.db, fn); }
}

const MOVED = ".embeddings-moved";

/**
 * Early transcripts kept each voice's embedding INSIDE `<slug>.transcript.json`, which is public. The transcriber now writes
 * them to `<slug>.embeddings.json` (never served). Once, at startup, move the old ones: write the private file first, then
 * rewrite the transcript without them (atomically). A marker file in the recordings folder says it's done, so the next start
 * doesn't read every transcript again. Returns how many were moved.
 */
export function moveEmbeddings(out: string): number {
  const marker = path.join(out, MOVED);
  if (existsSync(marker)) return 0;
  let moved = 0, failed = 0;
  for (const slug of readdirSync(out)) {
    if (slug.startsWith(".")) continue;
    const dir = path.join(out, slug), tf = path.join(dir, `${slug}.transcript.json`), ef = path.join(dir, `${slug}.embeddings.json`);
    try {
      if (!existsSync(tf)) continue;
      const text = readFileSync(tf, "utf8");
      if (!text.includes('"embeddings"')) continue;
      const t = JSON.parse(text) as { diarization?: { embeddings?: unknown } };
      const emb = t.diarization?.embeddings;
      if (!emb || typeof emb !== "object") continue;
      if (!existsSync(ef)) { writeFileSync(`${ef}.tmp`, JSON.stringify({ embeddings: emb })); renameSync(`${ef}.tmp`, ef); }
      delete t.diarization!.embeddings;
      writeFileSync(`${tf}.tmp`, JSON.stringify(t, null, 1));
      renameSync(`${tf}.tmp`, tf);
      moved++;
    } catch (e) { failed++; log.warn(`moving the voice embeddings of ${slug} failed: ${(e as Error).message}`); }
  }
  if (!failed) writeFileSync(marker, new Date().toISOString());
  if (moved) log.info(`moved the voice embeddings of ${moved} transcript(s) out of the public transcript file`);
  return moved;
}
