/**
 * Raw capture parts are removed only when the stitched MP4 is verified and old enough (parts.ts).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { deleteAudio, pruneAttempts, pruneParts } from "../src/parts.js";
import { need, tmpDir } from "./helpers.js";

const ffmpeg = need("ffmpeg");
const DAY = 86_400_000;

function recording(out: string, slug: string, o: { dur?: number; partBytes?: number; age?: number; output?: boolean } = {}) {
  const d = path.join(out, slug);
  mkdirSync(d, { recursive: true });
  const mp4 = path.join(d, `${slug}.mp4`);
  if (o.output !== false) {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=30:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", mp4]);
    const t = (Date.now() - (o.age ?? 10) * DAY) / 1000;
    utimesSync(mp4, t, t);
  }
  if (o.partBytes === undefined && o.output !== false) copyFileSync(mp4, path.join(d, "part_001.mkv")); else writeFileSync(path.join(d, "part_001.mkv"), "x".repeat(o.partBytes ?? 1000));
  writeFileSync(path.join(d, "manifest.json"), JSON.stringify({ output: `${slug}.mp4`, offsets: [{ part: 1, at: 0, dur: o.dur ?? 2 }] }));
  return d;
}
const run = (out: string, busy: string[] = []) => pruneParts({ out, days: 7, isBusy: (s) => busy.includes(s) });

describe("raw parts", { skip: ffmpeg }, () => {
  it("are removed once the MP4 is verified and old enough", async (t) => {
    const out = path.join(tmpDir(t), "rec");
    const d = recording(out, "ok");
    const freed = await run(out);
    assert.deepEqual(freed.map((x) => x[0]), ["ok"]);
    assert.equal(existsSync(path.join(d, "part_001.mkv")), false);
    assert.equal(existsSync(path.join(d, "ok.mp4")), true);
    assert.equal(existsSync(path.join(d, "manifest.json")), true);
  });

  it("stay when anything is in doubt", async (t) => {
    const out = path.join(tmpDir(t), "rec");
    const kept = [
      recording(out, "young", { age: 2 }),                       // MP4 is newer than the limit
      recording(out, "short", { dur: 600 }),                     // the MP4 is far shorter than the stitch recorded
      recording(out, "reencoded", { partBytes: 5_000_000 }),     // not a stream copy: the parts are the better quality
      recording(out, "nomp4", { output: false }),               // nothing to rely on
      recording(out, "busy"),                                    // a capture is using it
    ];
    const freed = await run(out, ["busy"]);
    assert.deepEqual(freed, []);
    for (const d of kept) assert.equal(existsSync(path.join(d, "part_001.mkv")), true, d);
  });
});

describe("failed attempts", () => {
  function attempt(out: string, slug: string, o: { age?: number; partBytes?: number; output?: boolean; dur?: number } = {}) {
    const d = path.join(out, slug);
    mkdirSync(d, { recursive: true });
    const output = o.output || o.dur ? `${slug}.mp4` : null;
    writeFileSync(path.join(d, "manifest.json"), JSON.stringify({ slug, output, offsets: o.dur ? [{ part: 1, at: 0, dur: o.dur }] : [] }));
    const t = (Date.now() - (o.age ?? 40) * DAY) / 1000;
    utimesSync(path.join(d, "manifest.json"), t, t);
    writeFileSync(path.join(d, "capture.log"), "joining\n");
    if (o.partBytes) writeFileSync(path.join(d, "part_001.mkv"), "x".repeat(o.partBytes));
    if (output) writeFileSync(path.join(d, `${slug}.mp4`), "v");
    return d;
  }
  const run = async (out: string, jobs: { slug: string; meetingRef: string; status: string }[], have: string[] = [], busy: string[] = [],
    probe: (file: string) => number | null = (file) => file.endsWith(`${path.sep}council.mp4`) ? 120 : null) =>
    (await pruneAttempts({ out, days: 30, jobs, hasVideo: (s) => have.includes(s), isBusy: (s) => busy.includes(s), probe })).map((x) => x[0]).sort();

  it("removes an old failed attempt that recorded nothing, or whose meeting has a good one; keeps the rest", async (t) => {
    const out = path.join(tmpDir(t), "rec");
    const dirs = {
      empty: attempt(out, "council-blocked"),                                        // a blocked join: nothing recorded
      sibling: attempt(out, "council-2", { partBytes: 5_000_000 }),                  // real parts, but the meeting has a good attempt
      lonely: attempt(out, "other-meeting", { partBytes: 5_000_000 }),               // real parts and no good attempt: someone may want to stitch it
      young: attempt(out, "young-blocked", { age: 3 }),                              // too new
      stitched: attempt(out, "stitched", { output: true }),                          // has a video
      running: attempt(out, "running-now"),                                          // a capture is using it
      done: attempt(out, "council", { dur: 120 }),                                   // the good attempt: its length matches the stitch
    };
    const jobs = [
      { slug: "council-blocked", meetingRef: "m1", status: "failed" }, { slug: "council-2", meetingRef: "m1", status: "interrupted" }, { slug: "council", meetingRef: "m1", status: "done" },
      { slug: "other-meeting", meetingRef: "m2", status: "stopped" }, { slug: "young-blocked", meetingRef: "m3", status: "failed" },
      { slug: "stitched", meetingRef: "m4", status: "failed" }, { slug: "running-now", meetingRef: "m5", status: "failed" },
    ];
    assert.deepEqual(await run(out, jobs, ["council", "stitched"], ["running-now"]), ["council-2", "council-blocked"]);
    for (const k of ["empty", "sibling"] as const) assert.equal(existsSync(dirs[k]), false, k);
    for (const k of ["lonely", "young", "stitched", "running", "done"] as const) assert.equal(existsSync(dirs[k]), true, k);
    assert.deepEqual(await run(out, jobs, ["council", "stitched"], ["running-now"]), [], "once");
  });

  it("keeps a large failed attempt when the sibling video's length does not match", async (t) => {
    const out = path.join(tmpDir(t), "rec");
    const sibling = attempt(out, "council-2", { partBytes: 5_000_000 });
    attempt(out, "council", { dur: 120 });
    const jobs = [
      { slug: "council-2", meetingRef: "m1", status: "interrupted" },
      { slug: "council", meetingRef: "m1", status: "done" },
    ];
    assert.deepEqual(await run(out, jobs, ["council"], [], () => null), []);
    assert.equal(existsSync(sibling), true);
  });
});

describe("youtube sound", () => {
  function sound(out: string) {
    const d = path.join(out, "council-yt");
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, "manifest.json"), JSON.stringify({ audioOnly: true, output: "council-yt.mp4" }));
    writeFileSync(path.join(d, "transcript.status.json"), JSON.stringify({ status: "done", finished: new Date(Date.now() - 86_400_000).toISOString() }));
    writeFileSync(path.join(d, "council-yt.transcript.json"), "{}");
    writeFileSync(path.join(d, "council-yt.mp4"), "sound");
    writeFileSync(path.join(d, "part_001.mkv"), "part");
    return d;
  }

  it("leaves the sound in place while a retranscribe is reading the agenda", (t) => {
    const out = path.join(tmpDir(t), "rec");
    const d = sound(out);
    writeFileSync(path.join(d, ".audio-hold"), "\n");
    assert.equal(deleteAudio({ out, slug: "council-yt", days: 0 }), null);
    assert.equal(existsSync(path.join(d, "council-yt.mp4")), true);
    assert.equal(existsSync(path.join(d, "audio.deleted")), false);
  });

  it("does not mark the sound deleted when a file could not be removed", (t) => {
    const out = path.join(tmpDir(t), "rec");
    const d = sound(out);
    rmSync(path.join(d, "council-yt.mp4"));
    mkdirSync(path.join(d, "council-yt.mp4"));
    assert.equal(deleteAudio({ out, slug: "council-yt", days: 0 }), null);
    assert.equal(existsSync(path.join(d, "audio.deleted")), false);
    assert.equal(existsSync(path.join(d, "council-yt.mp4")), true);
  });
});

