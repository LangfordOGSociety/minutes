/**
 * The encoder worker (src/encoder.ts): which recordings it picks, what it clears at start, and a pass over a real folder.
 * The GPU itself can't be tested here (no VAAPI in CI); the worker's CPU encoder stands in, and renditions.test.ts covers the fallback.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { Renditions } from "../src/renditions.js";
import { Scanner, clearStale, heightsFromEnv, main, scan, transcriberBusy } from "../src/encoder.js";
import { need, tmpDir } from "./helpers.js";

const ffmpeg = need("ffmpeg");

function recording(root: string, slug: string, o: { audioOnly?: boolean; output?: boolean; copies?: number[]; age?: number } = {}) {
  const d = path.join(root, slug);
  mkdirSync(d, { recursive: true });
  writeFileSync(path.join(d, "manifest.json"), JSON.stringify({ slug, output: `${slug}.mp4`, offsets: [{ part: 1, at: 0, dur: 2 }], ...(o.audioOnly ? { audioOnly: true } : {}) }));
  if (o.output !== false) {
    writeFileSync(path.join(d, `${slug}.mp4`), "x");
    const t = (Date.now() - (o.age ?? 0) * 86_400_000) / 1000;
    utimesSync(path.join(d, `${slug}.mp4`), t, t);
  }
  for (const h of o.copies ?? []) writeFileSync(path.join(d, `${slug}.${h}p.mp4`), "x");
  return d;
}

describe("encoder worker", () => {
  it("picks recordings with a stitched video, not sound-only ones, newest first, and knows which copies exist", (t) => {
    const root = path.join(tmpDir(t), "rec");
    recording(root, "old", { age: 10 });
    recording(root, "new", { age: 1, copies: [720] });
    recording(root, "sound", { audioOnly: true });          // a YouTube meeting: the video is embedded
    recording(root, "unstitched", { output: false });       // the manifest names a video that isn't there (yet)
    mkdirSync(path.join(root, "no-manifest"), { recursive: true });
    mkdirSync(path.join(root, ".documents"), { recursive: true });
    const d = recording(root, "tmp", { age: 3 });
    writeFileSync(path.join(d, "tmp.720p.mp4.tmp.mp4"), "x");   // a half-made copy is not a copy
    writeFileSync(path.join(d, "other.480p.mp4"), "x");         // another recording's name
    const todo = scan(root);
    assert.deepEqual(todo.map((x) => x.slug), ["new", "tmp", "old"]);
    assert.deepEqual(todo.find((x) => x.slug === "new")!.have, [720]);
    assert.deepEqual(todo.find((x) => x.slug === "tmp")!.have, []);
    assert.equal(todo[0].duration, 2);
    assert.deepEqual(scan(path.join(root, "missing")), []);
  });

  it("clears half-made copies at start, and reads the heights from the environment", (t) => {
    const root = path.join(tmpDir(t), "rec");
    const d = recording(root, "a", { copies: [480] });
    writeFileSync(path.join(d, "a.720p.mp4.tmp.mp4"), "x");
    assert.equal(clearStale(root), 1);
    assert.equal(existsSync(path.join(d, "a.720p.mp4.tmp.mp4")), false);
    assert.equal(existsSync(path.join(d, "a.480p.mp4")), true, "finished copies stay");
    assert.deepEqual(heightsFromEnv(undefined), [720, 480, 360]);
    assert.deepEqual(heightsFromEnv("360, 720,720"), [720, 360]);
    assert.throws(() => heightsFromEnv("720,10"), /RENDITIONS/);
  });

  it("one pass makes the missing copies next to the video and leaves the rest alone", { skip: ffmpeg }, async (t) => {
    const root = path.join(tmpDir(t), "rec");
    const d = recording(root, "council", { copies: [] });
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=2", "-c:v", "libx264", path.join(d, "council.mp4")]);
    const sound = recording(root, "sound", { audioOnly: true });
    await main({ RECORDINGS: root, RENDITIONS: "240,144", ENCODER: "x264", ENCODE_ONCE: "1" } as unknown as NodeJS.ProcessEnv);
    assert.equal(existsSync(path.join(d, "council.240p.mp4")), true);
    assert.equal(existsSync(path.join(d, "council.144p.mp4")), true);
    assert.equal(existsSync(path.join(d, "council.240p.mp4.tmp.mp4")), false);
    assert.equal(existsSync(path.join(sound, "sound.240p.mp4")), false);
    assert.equal(readFileSync(path.join(d, "manifest.json"), "utf8").includes("council.mp4"), true, "the manifest is never touched");
  });

  it("the worker process stays up between passes, picks up new recordings, and stops on SIGTERM", { skip: ffmpeg }, async (t) => {
    const root = path.join(tmpDir(t), "rec");
    mkdirSync(root, { recursive: true });
    const child = spawn(process.execPath, [path.resolve(".test-build/src/encoder.js")], { env: { ...process.env, RECORDINGS: root, RENDITIONS: "240", ENCODER: "x264", SCAN_S: "1" }, stdio: "ignore" });
    t.after(() => { child.kill("SIGKILL"); });
    let exited: number | null | undefined;
    child.on("exit", (code) => { exited = code; });
    // Nothing to do for a few passes: it must still be running (an unref'd timer ends the process with exit code 0 here).
    await new Promise((r) => setTimeout(r, 3500));
    assert.equal(exited, undefined, "the worker exited between passes");
    // A recording that appears later is found on a later pass.
    const d = recording(root, "later", { copies: [] });
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=2", "-c:v", "libx264", path.join(d, "later.mp4")]);
    const until = Date.now() + 15_000;
    while (!existsSync(path.join(d, "later.240p.mp4")) && Date.now() < until) await new Promise((r) => setTimeout(r, 250));
    assert.equal(existsSync(path.join(d, "later.240p.mp4")), true);
    child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(exited, 0, "SIGTERM ends it cleanly");
  });

  it("a Scanner reads a folder again only when it changed: the same task for a quiet folder, new copies, new and removed folders seen", (t) => {
    const root = path.join(tmpDir(t), "rec");
    const a = recording(root, "a", { age: 2 });
    recording(root, "b", { age: 1 });
    const sc = new Scanner();
    const first = sc.scan(root);
    assert.deepEqual(first.map((x) => x.slug), ["b", "a"], "newest first");
    // Nothing changed: the very same task objects, which means no folder was read again.
    const again = sc.scan(root);
    assert.equal(again[0], first[0]);
    assert.equal(again[1], first[1]);
    // A copy appears in a (the folder's modification time moves): a is read again, b is not.
    writeFileSync(path.join(a, "a.720p.mp4"), "x");
    const afterCopy = sc.scan(root);
    assert.deepEqual(afterCopy.find((x) => x.slug === "a")!.have, [720]);
    assert.equal(afterCopy.find((x) => x.slug === "b"), first[0]);
    // A new recording, and one that goes away.
    recording(root, "c", { age: 0 });
    rmSync(path.join(root, "b"), { recursive: true });
    assert.deepEqual(sc.scan(root).map((x) => x.slug), ["c", "a"]);
  });

  it("the transcriber's busy mark counts for ten minutes", (t) => {
    const root = path.join(tmpDir(t), "rec");
    mkdirSync(root, { recursive: true });
    assert.equal(transcriberBusy(root), false, "no mark: not busy");
    const mark = path.join(root, ".transcriber-busy");
    writeFileSync(mark, "{}");
    assert.equal(transcriberBusy(root), true);
    const old = (Date.now() - 11 * 60_000) / 1000;
    utimesSync(mark, old, old);
    assert.equal(transcriberBusy(root), false, "a mark nobody has touched for 11 minutes is a crash, not work");
  });

  it("while the transcriber is busy the worker encodes a recent recording and leaves an old one for later", { skip: ffmpeg }, async (t) => {
    const root = path.join(tmpDir(t), "rec");
    const mk = (slug: string) => {
      const d = recording(root, slug);
      execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=2", "-c:v", "libx264", path.join(d, `${slug}.mp4`)]);
      return d;
    };
    const fresh = mk("fresh"), old = mk("old");
    const r = new Renditions([240], { encoder: "x264" });
    const tasks = scan(root).map((x) => ({ ...x, videoMtime: x.slug === "old" ? Date.now() - 5 * 86_400_000 : Date.now() }));
    // The same rule the worker applies: busy transcriber, and the recording older than 36 hours: wait.
    const made = await r.run(tasks, (task) => task?.slug === "old");
    assert.equal(made, 1);
    assert.equal(existsSync(path.join(fresh, "fresh.240p.mp4")), true);
    assert.equal(existsSync(path.join(old, "old.240p.mp4")), false, "waits");
    const next = scan(root);   // the worker looks again each pass: the fresh recording now has its copy
    assert.equal(await r.run(next), 1, "and the old one is encoded once the transcriber is quiet");
    assert.equal(existsSync(path.join(old, "old.240p.mp4")), true);
  });
});

