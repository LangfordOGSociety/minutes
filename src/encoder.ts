/**
 * The encoder worker: the minutes-encoder container, run on the GPU node (k3s-07). It makes the smaller copies of
 * each recording (`<slug>.720p.mp4`, ... renditions.ts) on the AMD GPU's video encoder through VAAPI, so neither the web
 * server's 8 cores nor a capture's cores are used for it. It shares the recordings volume with the web server and the
 * transcriber, reads only each folder's manifest and the stitched video, and writes the copies next to them (a temporary
 * name first, then a rename). It never opens the database: the web server decides what is public, and finds the copies by
 * name on its next look at the folder.
 *
 * Environment:
 *   RECORDINGS       the volume (default /recordings)
 *   RENDITIONS       heights, "720,480,360" by default
 *   ENCODER          "vaapi" (default; falls back to x264 on the CPU if the GPU can't be used) or "x264"
 *   VAAPI_DEVICE     /dev/dri/renderD128
 *   ENCODER_THREADS  CPU threads for decoding and scaling (default 4)
 *   SCAN_S           seconds between looks at the volume (default 120)
 *   ENCODE_ONCE=1    one pass, then exit (tests, a manual run)
 *
 * It yields to the transcriber on the same GPU: while the transcriber has been touching `.transcriber-busy`, recordings older than
 * 36 hours wait for it to be quiet (`transcriberBusy`).
 *
 * Recordings whose parts hold sound only (a YouTube meeting: the video is embedded from YouTube) are skipped.
 */
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { DEFAULT_LADDER, RENDITION_RE, Renditions, type RenditionTask } from "./renditions.js";
import { logger, SLUG_RE } from "./util.js";

const log = logger("encoder");
const FRESH_MS = 36 * 3_600_000;
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

interface Seen { sig: string; task: RenditionTask | null; videoMtime: number }

/** One folder: its task if it has a stitched video that may want copies, and when that video was made. */
function readFolder(root: string, slug: string): { task: RenditionTask | null; videoMtime: number } {
  const dir = path.join(root, slug);
  let m: { output?: unknown; audioOnly?: unknown; offsets?: { dur?: number }[] };
  try { m = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")); } catch { return { task: null, videoMtime: 0 }; }
  if (m.audioOnly === true || typeof m.output !== "string" || !FILE_RE.test(m.output)) return { task: null, videoMtime: 0 };
  let videoMtime: number;
  try { videoMtime = statSync(path.join(dir, m.output)).mtimeMs; } catch { return { task: null, videoMtime: 0 }; }
  const have: number[] = [];
  try {
    for (const f of readdirSync(dir)) {
      const r = RENDITION_RE.exec(f);
      if (r && r[1] === slug) have.push(Number(r[2]));
    }
  } catch { return { task: null, videoMtime: 0 }; }
  const dur = (m.offsets ?? []).reduce((s, o) => s + (Number(o.dur) || 0), 0);
  return { task: { slug, video: m.output, dir, duration: dur > 0 ? dur : null, have, videoMtime }, videoMtime };
}

const stamp = (p: string): string => { try { const s = statSync(p); return `${s.mtimeMs}:${s.size}`; } catch { return "-"; } };

/** Remembers each folder by what the folder and its manifest looked like (the folder's mtime moves when a copy or the video appears, the
 *  manifest's when the capture or stitch ends), and reads again only a folder that changed: with thousands of recordings on CephFS, a
 *  pass that read every manifest, listed every folder and statted every video (and sorted by statting again) was a metadata storm
 *  every two minutes. A pass over a quiet volume is two stats a folder. */
export class Scanner {
  private seen = new Map<string, Seen>();

  scan(root: string): RenditionTask[] {
    let names: string[] = [];
    try { names = readdirSync(root); } catch { return []; }
    const next = new Map<string, Seen>();
    for (const slug of names) {
      if (!SLUG_RE.test(slug)) continue;
      const dir = path.join(root, slug);
      const sig = `${stamp(dir)}|${stamp(path.join(dir, "manifest.json"))}`;
      const old = this.seen.get(slug);
      if (old && old.sig === sig) { next.set(slug, old); continue; }
      next.set(slug, { sig, ...readFolder(root, slug) });
    }
    this.seen = next;
    // Newest first: a meeting people are waiting for before an old backfill.
    return [...next.values()].filter((x): x is Seen & { task: RenditionTask } => x.task !== null).sort((a, b) => b.videoMtime - a.videoMtime).map((x) => x.task);
  }
}

/** The recordings that have a stitched video and may want copies (a fresh read of everything: tests, one-off runs). */
export function scan(root: string): RenditionTask[] { return new Scanner().scan(root); }

/** True while the transcriber is making a final transcript (it touches `.transcriber-busy` with every status update; one older than ten minutes is a crash). */
export function transcriberBusy(root: string, now = Date.now()): boolean {
  try { return now - statSync(path.join(root, ".transcriber-busy")).mtimeMs < 10 * 60_000; } catch { return false; }
}

/** Half-made copies from a worker that was stopped hard: this is the only worker, so every temporary copy is stale at start. */
export function clearStale(root: string): number {
  let n = 0;
  try {
    for (const slug of readdirSync(root)) {
      const dir = path.join(root, slug);
      let files: string[] = [];
      try { files = readdirSync(dir); } catch { continue; }
      for (const f of files) if (/\.\d{3,4}p\.mp4\.tmp\.mp4$/.test(f)) { rmSync(path.join(dir, f), { force: true }); n++; }
    }
  } catch { /* no volume yet */ }
  return n;
}

export function heightsFromEnv(v: string | undefined): number[] {
  if (!v?.trim()) return DEFAULT_LADDER;
  const hs = v.split(",").map((x) => Number.parseInt(x, 10));
  if (hs.some((h) => !(h >= 144 && h <= 2160))) throw new Error("RENDITIONS: heights like 720,480,360");
  return [...new Set(hs)].sort((a, b) => b - a);
}

export async function main(env = process.env): Promise<void> {
  const root = env.RECORDINGS ?? "/recordings";
  const ladder = heightsFromEnv(env.RENDITIONS);
  const encoder = env.ENCODER === "x264" ? "x264" : "vaapi";
  const r = new Renditions(ladder, { encoder, device: env.VAAPI_DEVICE || "/dev/dri/renderD128", threads: Number.parseInt(env.ENCODER_THREADS ?? "", 10) || 4 });
  const every = (Number.parseInt(env.SCAN_S ?? "", 10) || 120) * 1000;
  const scanner = new Scanner();
  let stopping = false, wake: (() => void) | null = null;
  const stop = () => { stopping = true; r.abort(); wake?.(); };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  log.info(`encoding ${ladder.join(", ")}p with ${encoder} for ${root}`);
  const cleared = clearStale(root);
  if (cleared) log.info(`removed ${cleared} half-made copy(ies) from a stopped run`);
  for (;;) {
    try {
      // The GPU does the transcripts first: while the transcriber is at work, only a recording from the last day and a half is encoded (so
      // tonight's meeting has its copies in the morning); an older one waits until it is quiet. The transcriber never waits for this worker.
      let yielded = false;
      const made = await r.run(scanner.scan(root), (task) => {
        const wait = transcriberBusy(root) && Date.now() - (task?.videoMtime ?? 0) > FRESH_MS;
        if (wait && !yielded) { yielded = true; log.info("the transcriber is busy: older recordings wait"); }
        return wait;
      });
      if (made) log.info(`pass done: ${made} copy(ies) made`);
    } catch (e) { log.warn("a pass failed", e); }
    if (stopping || env.ENCODE_ONCE === "1") return;
    // The timer must keep the process alive: an unref'd one lets Node exit between passes (exit 0, a crash loop under Kubernetes).
    await new Promise<void>((res) => { wake = res; setTimeout(res, every); });
    wake = null;
    if (stopping) return;
  }
}

// Run as the container's command (not when imported by a test).
if (process.argv[1] && /encoder\.js$/.test(process.argv[1])) {
  main().then(() => process.exit(0), (e) => { log.error("the encoder stopped", e); process.exit(1); });
}
