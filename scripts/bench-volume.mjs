#!/usr/bin/env node
/**
 * How long the app's folder scans take on a given volume, with a synthetic set of recording folders.
 * Run it on the volume that matters (the pod's /recordings is CephFS): production media is not a laptop disk.
 *
 *   node scripts/bench-volume.mjs <dir on that volume> [folders=1000]
 *   DIST=/app/dist node /tmp/bench-volume.mjs /backups 1000      # in the pod
 *
 * It makes <dir>/.bench-<pid>/ (hidden: the scanners skip it) with <folders> folders, each shaped like a
 * finished recording (manifest, stitched video, a transcript with its subtitles, a status file, three copies), times the
 * real listRecordings() and the encoder's scan() cold and warm, and removes the tree. Empty files: it costs metadata, not space.
 */
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const dist = process.env.DIST ? `file://${process.env.DIST}/` : new URL("../dist/", import.meta.url).href;
const { listRecordings } = await import(dist + "recordings.js");
const encoder = await import(dist + "encoder.js");
const { Scanner, scan } = encoder;   // Scanner is missing from an older build: then only the old scan is timed
const dir = path.resolve(process.argv[2] ?? ".");
const N = Number(process.argv[3] ?? 1000);
const root = path.join(dir, `.bench-${process.pid}`);
const ms = (t0) => `${(performance.now() - t0).toFixed(0)} ms`;
const best = (f, n = 5) => { const ts = []; for (let i = 0; i < n; i++) { const t0 = performance.now(); f(); ts.push(performance.now() - t0); } return `${Math.min(...ts).toFixed(0)}-${Math.max(...ts).toFixed(0)} ms`; };

try {
  let t0 = performance.now();
  mkdirSync(root, { recursive: true });
  for (let i = 0; i < N; i++) {
    const slug = `meeting-${String(i).padStart(5, "0")}`, d = path.join(root, slug);
    mkdirSync(d);
    writeFileSync(path.join(d, "manifest.json"), JSON.stringify({ slug, scheduledStart: new Date(Date.now() - i * 86_400_000).toISOString(), outcome: "ended", parts: [{ index: 1, file: "part_001.mkv", started: "2026-01-01T00:00:00Z", ended: "2026-01-01T01:00:00Z" }], offsets: [{ part: 1, at: 0, dur: 3600 }], output: `${slug}.mp4` }));
    writeFileSync(path.join(d, "transcript.status.json"), JSON.stringify({ status: "done" }));
    for (const f of [`${slug}.mp4`, `${slug}.vtt`, `${slug}.srt`, `${slug}.txt`, `${slug}.transcript.json`, `${slug}.jpg`, `${slug}.720p.mp4`, `${slug}.480p.mp4`, `${slug}.360p.mp4`]) writeFileSync(path.join(d, f), "");
  }
  console.log(`made ${N} folders (${N * 11} files) in ${ms(t0)}`);

  const sched = { activeSlugs: () => new Set(), jobBySlug: () => undefined, meetings: { list: () => [] } };
  const list = () => listRecordings(root, sched, "America/Vancouver");
  t0 = performance.now(); const first = list(); console.log(`listRecordings cold (reads every folder):  ${ms(t0)}  (${first.length} recordings)`);
  console.log(`listRecordings warm (3 stats a folder):    ${best(list)}`);
  t0 = performance.now(); readdirSync(root); console.log(`readdir of the volume root:                ${ms(t0)}`);
  t0 = performance.now(); for (const s of readdirSync(root)) statSync(path.join(root, s)); console.log(`one stat per folder:                       ${ms(t0)}`);
  t0 = performance.now(); const todo = scan(root); console.log(`encoder scan() cold:                       ${ms(t0)}  (${todo.length} folders)`);
  console.log(`encoder scan, no memory (the old worker):  ${best(() => scan(root))}`);
  if (Scanner) { const sc = new Scanner(); sc.scan(root); console.log(`encoder Scanner, quiet volume (now):       ${best(() => sc.scan(root))}`); }
} finally {
  const t0 = performance.now();
  rmSync(root, { recursive: true, force: true });
  console.log(`removed the tree in ${ms(t0)}`);
}
