import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { openDb, type DB } from "../src/db.js";
import { BadRequest, SHUTDOWN_WAIT_MS, Scheduler, redactLog, type SchedulerOpts } from "../src/jobs.js";
import { inDays, tmpDir } from "./helpers.js";

const LINK = "https://zoom.us/j/87093163922?pwd=429539";

function setup(t: TestContext, out = tmpDir(t)): { s: Scheduler; db: DB; out: string; reopen: () => Scheduler } {
  const o: SchedulerOpts = {
    out, entry: "/nonexistent/index.js", auth: null, defaultName: "Recorder",
    leadMs: 0, noShowMs: 30 * 60_000, maxConcurrent: 1, width: 1280, height: 720,
  };
  const db = openDb(path.join(out, "minutes.db"));
  t.after(() => db.close());
  // Starts are days ahead, so nothing is ever due and no capture launches.
  return { s: new Scheduler(o, db), db, out, reopen: () => new Scheduler(o, db) };
}

/** Assert fn throws a BadRequest with this HTTP status. */
function refuses(fn: () => unknown, status: number, msg?: RegExp): void {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof BadRequest, String(e));
    assert.equal(e.status, status);
    if (msg) assert.match(e.message, msg);
    return true;
  });
}

describe("Scheduler", () => {
  it("adds a job with its own meeting and keeps it across restarts", (t) => {
    const { s, reopen } = setup(t);
    const j = s.add({ link: LINK, start: inDays(2), slug: "council-a", name: "Rec\u0007 (Eric)" });
    assert.equal(j.status, "scheduled");
    assert.equal(j.name, "Rec (Eric)");
    const m = s.meetings.get(j.meetingRef);
    assert.equal(m?.link, LINK);
    assert.equal(m?.slug, "council-a");
    assert.equal(m?.platform, "zoom");
    const again = reopen().get(j.id);
    assert.equal(again?.slug, "council-a");
    assert.equal(again?.meetingRef, j.meetingRef);
  });

  it("validates new jobs", (t) => {
    const { s, out } = setup(t);
    refuses(() => s.add({ start: inDays(1) }), 400, /link is required/);
    refuses(() => s.add({ link: "https://example.com/j/87093163922", start: inDays(1) }), 400, /meeting link/);
    refuses(() => s.add({ link: LINK }), 400, /start is required/);
    refuses(() => s.add({ link: LINK, start: "whenever" }), 400, /parse/);
    refuses(() => s.add({ link: LINK, start: inDays(-1) }), 400, /past/);
    refuses(() => s.add({ link: LINK, start: inDays(1), slug: "../etc" }), 400, /name must be/);
    refuses(() => s.add({ link: LINK, start: inDays(1), email: "nope" }), 400, /email/);
    s.add({ link: LINK, start: inDays(1), slug: "dup" });
    refuses(() => s.add({ link: LINK, start: inDays(1), slug: "dup" }), 409, /already exists/);
    mkdirSync(path.join(out, "on-disk"));
    refuses(() => s.add({ link: LINK, start: inDays(1), slug: "on-disk" }), 409, /already exists/);
  });

  it("edits: blank keeps the link and email, start goes to the meeting", (t) => {
    const { s } = setup(t);
    const j = s.add({ link: LINK, start: inDays(1), slug: "a", email: "rec@example.com" });
    const start = inDays(3);
    const e = s.update(j.id, { link: "", start, slug: "b", email: "" });
    assert.equal(e.link, LINK);
    assert.equal(e.email, "rec@example.com");
    assert.equal(e.slug, "b");
    assert.equal(e.start, start);
    assert.equal(s.meetings.get(j.meetingRef)?.start, start);
    assert.equal(s.meetings.get(j.meetingRef)?.slug, "b");
    assert.equal(s.update(j.id, { clearEmail: true }).email, undefined);
    // Nothing is applied when any field is bad.
    refuses(() => s.update(j.id, { slug: "c", start: "never" }), 400);
    assert.equal(s.get(j.id)?.slug, "b");
  });

  it("cancels, then refuses to edit or cancel again", (t) => {
    const { s } = setup(t);
    const j = s.add({ link: LINK, start: inDays(1), slug: "a" });
    assert.equal(s.cancel(j.id).status, "cancelled");
    refuses(() => s.update(j.id, { name: "x" }), 409, /only scheduled/);
    refuses(() => s.cancel(j.id), 409, /already cancelled/);
    refuses(() => s.cancel("nope"), 404);
  });

  it("retry makes a new attempt in its own folder", (t) => {
    const { s, out } = setup(t);
    const j = s.add({ link: LINK, start: inDays(1), slug: "council", name: "Rec", email: "rec@example.com" });
    refuses(() => s.retry(j.id), 409, /only a finished one/);
    s.cancel(j.id);
    mkdirSync(path.join(out, "council-2")); // a folder left by something else
    const r = s.retry(j.id);
    assert.equal(r.slug, "council-3");
    assert.equal(r.meetingRef, j.meetingRef);
    assert.equal(r.link, LINK);
    assert.equal(r.name, "Rec");
    assert.equal(r.email, "rec@example.com");
    assert.equal(r.start, s.meetings.get(j.meetingRef)?.start);
    // One active attempt per meeting.
    refuses(() => s.retry(j.id), 409, /already scheduled/);
  });

  it("imports jobs.json once and marks lost captures interrupted", (t) => {
    const out = tmpDir(t);
    const old = [
      { id: "j1", link: LINK, start: inDays(-1), slug: "was-running", name: "Rec", status: "running", createdAt: inDays(-2) },
      { id: "j2", link: LINK, start: inDays(1), slug: "later", name: "Rec", status: "scheduled", createdAt: inDays(-2) },
    ];
    writeFileSync(path.join(out, "jobs.json"), JSON.stringify(old));
    const { s } = setup(t, out);
    assert.ok(!existsSync(path.join(out, "jobs.json")));
    assert.ok(existsSync(path.join(out, "jobs.json.migrated")));
    assert.equal(s.get("j1")?.status, "interrupted");
    assert.equal(s.get("j2")?.status, "scheduled");
    for (const id of ["j1", "j2"]) assert.ok(s.meetings.get(s.get(id)!.meetingRef), `meeting for ${id}`);
    assert.deepEqual(JSON.parse(readFileSync(path.join(out, "active.json"), "utf8")), []);
  });
});

describe("capture output reaches the server's log", () => {
  it("forwards a child's lines whole and tagged with the folder, skipping blank lines", async () => {
    const { PassThrough } = await import("node:stream");
    const { forwardLines } = await import("../src/jobs.js");
    const s = new PassThrough(), seen: string[] = [];
    forwardLines(s, "council-2026-12-08", (x) => seen.push(x));
    s.write("2026-12-08T02:00:00.000Z INFO  runner   joining https://zoom.us/j/87093163922\n\n2026-12-08T02:00:0");
    s.write("5.000Z INFO  runner   in_meeting\n");
    s.write("joining https://zoom.us/j/87093163922?pwd=429539&x=1 and \"https://app.zoom.us/wc/join/1?pwd=abc123\"\n");
    s.end("last line without a newline");
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(seen, [
      "[council-2026-12-08] 2026-12-08T02:00:00.000Z INFO  runner   joining https://zoom.us/j/87093163922\n",
      "[council-2026-12-08] 2026-12-08T02:00:05.000Z INFO  runner   in_meeting\n",
      "[council-2026-12-08] joining https://zoom.us/j/87093163922?pwd=<hidden>&x=1 and \"https://app.zoom.us/wc/join/1?pwd=<hidden>\"\n",
      "[council-2026-12-08] last line without a newline\n",
    ]);
  });

  it("redacts a passcode in capture.log, including one split across chunks", async () => {
    const { Writable } = await import("node:stream");
    const chunks: string[] = [];
    const dest = new Writable({ write(c, _e, cb) { chunks.push(c.toString()); cb(); } });
    const t = redactLog();
    t.pipe(dest);
    t.write("open https://zoom.us/j/1?pwd=42");
    t.write("9539&x=1\nnext\n");
    t.end("tail https://zoom.us/j/2?pwd=secret");
    await new Promise((r) => dest.on("finish", r));
    const text = chunks.join("");
    assert.match(text, /pwd=<hidden>&x=1/);
    assert.match(text, /pwd=<hidden>$/);
    assert.doesNotMatch(text, /429539|secret/);
  });
});

describe("a cancel during launch", () => {
  it("does not spawn the child, and the job stays cancelled", async (t) => {
    const out = tmpDir(t);
    const entry = path.join(out, "entry.mjs");
    writeFileSync(entry, `import { writeFileSync } from "node:fs";
      const a = process.argv; const get = (k) => a[a.indexOf(k) + 1];
      writeFileSync(get("--out") + "/spawned", process.env.CAPTURE_LINK ?? "");
      setInterval(() => {}, 1000);\n`);
    const db = openDb(path.join(out, "minutes.db"));
    t.after(() => db.close());
    let s: Scheduler;
    const o: SchedulerOpts = {
      out, entry, auth: null, defaultName: "Recorder", leadMs: 0, noShowMs: 30 * 60_000, maxConcurrent: 1, width: 1280, height: 720,
      beforeLaunch: async (j) => { s.cancel(j.id); },
    };
    s = new Scheduler(o, db);
    const j = s.add({ link: "https://saanich.ca.granicus.com/player/clip/1356", start: "2020-01-01T00:00:00Z", slug: "clip" });
    s.start();
    for (let i = 0; i < 100 && s.get(j.id)!.status === "scheduled"; i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(s.get(j.id)!.status, "cancelled");
    assert.equal(existsSync(path.join(out, "spawned")), false);
    await s.shutdown();
  });

  it("passes the link in the environment, not on the command line, and the log hides a passcode", async (t) => {
    const out = tmpDir(t);
    const entry = path.join(out, "entry.mjs");
    writeFileSync(entry, `import { mkdirSync, writeFileSync } from "node:fs"; import path from "node:path";
      const a = process.argv; const get = (k) => a[a.indexOf(k) + 1];
      const dir = path.join(get("--out"), get("--slug")); mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "args.json"), JSON.stringify(a.slice(2)));
      writeFileSync(path.join(dir, "env-link"), process.env.CAPTURE_LINK ?? "");
      console.log("opening https://zoom.us/j/1?pwd=429539");
      writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ outcome: "ended" }));
      setTimeout(() => process.exit(0), 30);\n`);
    const db = openDb(path.join(out, "minutes.db"));
    t.after(() => db.close());
    const s = new Scheduler({ out, entry, auth: null, defaultName: "Recorder", leadMs: 0, noShowMs: 30 * 60_000, maxConcurrent: 1, width: 8, height: 8 }, db);
    const link = "https://zoom.us/j/87093163922?pwd=429539";
    // A stream job: no display. YouTube is stream, and this link is only checked for the platform.
    const j = s.add({ link: "https://www.youtube.com/watch?v=abcdefghijk", start: new Date(Date.now() + 20_000).toISOString(), slug: "yt" });
    s.start();
    for (let i = 0; i < 100 && s.get(j.id)!.status !== "done" && s.get(j.id)!.status !== "failed"; i++) await new Promise((r) => setTimeout(r, 20));
    const args = JSON.parse(readFileSync(path.join(out, "yt", "args.json"), "utf8")) as string[];
    assert.equal(args.includes("--link"), false);
    assert.equal(readFileSync(path.join(out, "yt", "env-link"), "utf8"), "https://www.youtube.com/watch?v=abcdefghijk");
    let log = "";
    for (let i = 0; i < 20 && !log.includes("pwd="); i++) {
      await new Promise((r) => setTimeout(r, 25));
      try { log = readFileSync(path.join(out, "yt", "capture.log"), "utf8"); } catch { /* still closing */ }
    }
    assert.match(log, /pwd=<hidden>/);
    assert.doesNotMatch(log, /429539/);
    assert.ok(link.includes("pwd="));
    await s.shutdown();
  });
});

describe("shutdown wait", () => {
  it("fits inside the pod grace period", () => {
    assert.equal(SHUTDOWN_WAIT_MS, 170_000);
    assert.ok(SHUTDOWN_WAIT_MS < 180_000);
  });
});
