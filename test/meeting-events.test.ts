/**
 * A recording's life in the meeting's history and in webhooks: recording start and end, stitching, smaller copies, transcription.
 * Noticed from the files (manifest events and parts, encode.status.json, transcript.status.json), at the times they say.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { tmpDir, type HasAfter, inDays } from "./helpers.js";
import { Client, startApp } from "./server.js";

const LINK = "https://zoom.us/j/87093163922?pwd=s3cret-pass";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ago = (min: number, base = Date.now()) => new Date(base - min * 60_000).toISOString();

function recording(out: string, slug: string, base: number) {
  const dir = path.join(out, slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({
    slug, link: LINK, scheduledStart: ago(50, base), outcome: "ended", output: `${slug}.mp4`,
    parts: [{ index: 1, file: "part_001.mkv", started: ago(50, base), ended: ago(30, base) }, { index: 2, file: "part_002.mkv", started: ago(28, base), ended: ago(10, base) }],
    events: [{ t: ago(50, base), event: "state", state: "in_meeting" }, { t: ago(10, base), event: "stitching", parts: 2 }, { t: ago(8, base), event: "stitched", output: `${slug}.mp4` }],
    offsets: [{ part: 1, at: 0, dur: 1200 }, { part: 2, at: 1200, dur: 1080 }], gaps: [],
  }));
  writeFileSync(path.join(dir, `${slug}.mp4`), "video");
  writeFileSync(path.join(dir, "encode.status.json"), JSON.stringify({ status: "done", started: ago(7, base), finished: ago(3, base), heights: [720, 480], encoder: "vaapi", error: null }));
  writeFileSync(path.join(dir, "transcript.status.json"), JSON.stringify({ status: "running", started: ago(6, base), stage: "transcribing", progress: 10 }));
}

async function world(t: TestContext) {
  const cleanups: (() => unknown)[] = [];
  t.after(async () => { for (const f of cleanups.reverse()) await f(); });
  const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
  const out = path.join(tmpDir(hooks), "rec");
  const got: { headers: IncomingHttpHeaders; body: string }[] = [];
  const sink = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => { got.push({ headers: req.headers, body: Buffer.concat(chunks).toString("utf8") }); res.writeHead(200).end("ok"); });
  });
  await new Promise<void>((r) => sink.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise<void>((r) => sink.close(() => r())));
  const { app, base } = await startApp(hooks, out);
  const admin = new Client(base);
  await app.accounts.create({ email: "admin@example.com", role: "admin", password: "admin password 1" });
  await admin.login("admin@example.com", "admin password 1");
  const made = await admin.post("/api/admin/webhooks", { label: "Desk", url: `http://127.0.0.1:${(sink.address() as AddressInfo).port}/hook`,
    events: ["stitch.started", "stitch.ended", "encoding.started", "encoding.ended", "transcription.started", "transcription.ended"] });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  const add = (slug: string) => { const j = app.sched.add({ link: LINK, start: inDays(1), slug }); app.sched.cancel(j.id); return j; };
  return { app, base, out, admin, got, add };
}

describe("a recording's life in the history", () => {
  it("shows recording, stitching, smaller copies and transcription at the times the files say, once, newest first", async (t) => {
    const { app, base, out, add } = await world(t);
    add("council-ev");
    recording(out, "council-ev", Date.now());
    app.checkTranscripts(); app.checkTranscripts();
    const m = (await new Client(base).get("/api/meetings/council-ev")).json;
    const kinds = m.history.map((c: { kind: string }) => c.kind);
    assert.deepEqual([...kinds].sort(), ["encoding_ended", "encoding_started", "recording_ended", "recording_started", "stitch_ended", "stitch_started", "transcript_started"], "each once, two passes");
    const at = (k: string) => m.history.find((c: { kind: string }) => c.kind === k);
    assert.ok(Math.abs(Date.parse(at("recording_started").at) - Date.parse(ago(50))) < 5000, "the first part's start, not when it was noticed");
    assert.ok(Math.abs(Date.parse(at("stitch_ended").at) - Date.parse(ago(8))) < 5000);
    assert.equal(at("recording_ended").detail, "40 min, 2 parts");
    assert.equal(at("stitch_ended").detail, "38 min");
    assert.equal(at("encoding_ended").detail, "720p, 480p");
    assert.deepEqual(m.history.map((c: { at: string }) => c.at), [...m.history.map((c: { at: string }) => c.at)].sort().reverse(), "newest first by when it happened");
    // The page words them.
    assert.doesNotMatch(JSON.stringify(m), /pwd|s3cret|87093163922|manifest/);
  });

  it("keeps the recording's bookkeeping out of the site-wide news, and out of the home page's updates", async (t) => {
    const { app, base, out, add } = await world(t);
    add("council-ev2");
    recording(out, "council-ev2", Date.now());
    app.checkTranscripts();
    const news = (await new Client(base).get("/api/changes?limit=100")).json as { kind: string }[];
    assert.ok(!news.some((c) => /^(recording|stitch|encoding)_|^transcript_started$/.test(c.kind)), news.map((c) => c.kind).join(","));
  });

  it("a recording still being captured has a start but no end, and a failed or interrupted copy run claims no finish", async (t) => {
    const { app, base, out, add } = await world(t);
    const j = app.sched.add({ link: LINK, start: inDays(1), slug: "live-now" });   // scheduled = active
    void j;
    const dir = path.join(out, "live-now");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ slug: "live-now", outcome: "pending", output: null, parts: [{ index: 1, file: "part_001.mkv", started: ago(5), ended: null }], events: [] }));
    add("interrupted-enc");
    recording(out, "interrupted-enc", Date.now());
    writeFileSync(path.join(out, "interrupted-enc", "encode.status.json"), JSON.stringify({ status: "interrupted", started: ago(7), finished: ago(6), heights: [720], encoder: "x264", error: null }));
    app.checkTranscripts();
    const live = (await new Client(base).get("/api/meetings/live-now")).json.history.map((c: { kind: string }) => c.kind);
    assert.deepEqual(live.filter((k: string) => k.startsWith("recording_")), ["recording_started"]);
    const enc = (await new Client(base).get("/api/meetings/interrupted-enc")).json.history.map((c: { kind: string }) => c.kind);
    assert.ok(enc.includes("encoding_started")); assert.ok(!enc.includes("encoding_ended"));
  });
});

describe("the same events in webhooks", () => {
  it("sends stitch, encoding and transcription starts for what just happened, signed, without the link", async (t) => {
    const { app, out, got, add } = await world(t);
    add("council-hook");
    recording(out, "council-hook", Date.now());
    app.checkTranscripts();
    await app.webhooks.pump();
    for (let i = 0; i < 40 && got.length < 4; i++) await sleep(25);
    const events = got.map((h) => h.headers["x-minutes-event"]).sort();
    // (encoding.ended is the existing one, sent when the smaller copies are found on disk; this fixture has none.)
    assert.deepEqual(events, ["encoding.started", "stitch.ended", "stitch.started", "transcription.started"], events.join(","));
    assert.doesNotMatch(got.map((h) => h.body).join("\n"), /s3cret|pwd=|zoom\.us|87093163922/);
    const stitched = JSON.parse(got.find((h) => h.headers["x-minutes-event"] === "stitch.ended")!.body);
    assert.equal(stitched.event, "stitch.ended");
    assert.equal(stitched.data.meeting.slug, "council-hook");
    assert.equal(stitched.data.recording.slug, "council-hook");
    assert.equal(stitched.data.recording.seconds, 2280);
    const enc = JSON.parse(got.find((h) => h.headers["x-minutes-event"] === "encoding.started")!.body);
    assert.deepEqual(enc.data.recording.heights, [720, 480]); assert.equal(enc.data.recording.encoder, "vaapi");
    // Once only: another pass sends nothing new.
    const n = got.length;
    app.checkTranscripts(); await app.webhooks.pump(); await sleep(100);
    assert.equal(got.length, n);
  });

  it("does not announce the archive: events from days ago are in the history but not sent", async (t) => {
    const { app, base, out, got, add } = await world(t);
    add("old-council");
    recording(out, "old-council", Date.now() - 5 * 86_400_000);
    app.checkTranscripts();
    await app.webhooks.pump(); await sleep(100);
    assert.equal(got.length, 0, got.map((h) => h.headers["x-minutes-event"]).join(","));
    const h = (await new Client(base).get("/api/meetings/old-council")).json.history.map((c: { kind: string }) => c.kind);
    assert.ok(h.includes("stitch_ended") && h.includes("encoding_ended"), h.join(","));
  });
});
