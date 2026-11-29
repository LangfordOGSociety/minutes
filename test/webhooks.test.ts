/**
 * Admin webhooks: signed JSON for the public life of a meeting, never the
 * join link. Old transcripts and copies already on disk are not announced.
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { openDb } from "../src/db.js";
import { Webhooks, checkWebhookUrl } from "../src/webhooks.js";
import { tmpDir } from "./helpers.js";
import { Client, startApp } from "./server.js";

const ev = ["meeting.scheduled", "recording.started", "recording.ended", "transcription.ended", "diarization.ended", "encoding.ended"];

function world(t: import("node:test").TestContext) {
  const db = openDb(path.join(tmpDir(t), "x.db"));
  t.after(() => db.close());
  return db;
}

describe("webhook addresses", () => {
  it("https on a public host, and nothing aimed at the private network", async () => {
    const prev = process.env.MINUTES_ALLOW_PRIVATE_HOSTS;
    delete process.env.MINUTES_ALLOW_PRIVATE_HOSTS;
    try {
      await assert.rejects(checkWebhookUrl("https://127.0.0.1/hook"), /public web server/);
      await assert.rejects(checkWebhookUrl("https://10.1.1.1/hook"), /public web server/);
      await assert.rejects(checkWebhookUrl("http://example.com/hook"), /must be https/);
      await assert.rejects(checkWebhookUrl("https://user:pw@example.com/hook"), /username or password/);
      await assert.rejects(checkWebhookUrl("not a url"), /isn't a URL/);
    } finally {
      if (prev !== undefined) process.env.MINUTES_ALLOW_PRIVATE_HOSTS = prev;
    }
  });
});

describe("delivery", () => {
  it("signs the body, sends once, retries a 500, and drops a 400 or a redirect", async (t) => {
    const db = world(t);
    const logged: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string | Uint8Array) => { logged.push(String(chunk)); return true; }) as typeof process.stderr.write;
    t.after(() => { process.stderr.write = write; });
    const calls: { url: string; body: string; sig: string | null; event: string | null }[] = [];
    let status = 500;
    const hooks = new Webhooks(db, {
      fetchImpl: async (url, init) => {
        const h = init.headers as Record<string, string>;
        calls.push({ url, body: String(init.body), sig: h["x-minutes-signature"], event: h["x-minutes-event"] });
        return new Response("x", { status, headers: status === 302 ? { location: "http://10.2.2.2/landed" } : {} });
      },
    });
    const made = await hooks.create({ label: "Desk", url: "http://127.0.0.1:9/hook", events: ev });
    assert.equal(JSON.stringify(hooks.list()).includes(made.secret), false);
    hooks.emit("recording.started", "rec:1", { meeting: { title: "Council" }, capture: { slug: "c" } });
    hooks.emit("recording.started", "rec:1", { meeting: { title: "again" } });
    const started = Date.now();
    assert.equal(await hooks.pump(), 0);
    assert.equal(calls.length, 1);
    const sig = /^t=(\d+),v1=([0-9a-f]+)$/.exec(calls[0].sig ?? "");
    assert.ok(sig);
    assert.equal(createHmac("sha256", made.secret).update(`${sig[1]}.${calls[0].body}`).digest("hex"), sig[2]);
    const payload = JSON.parse(calls[0].body);
    assert.equal(payload.event, "recording.started");
    assert.equal(payload.data.meeting.title, "Council");
    assert.equal(await hooks.pump(new Date(started + 10_000)), 0);
    assert.equal(calls.length, 1);
    status = 200;
    assert.equal(await hooks.pump(new Date(started + 120_000)), 1);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].body, calls[0].body);

    status = 400;
    hooks.emit("recording.ended", "rec:1:end", { capture: { outcome: "ended" } });
    assert.equal(await hooks.pump(), 0);
    const n = calls.length;
    assert.equal(await hooks.pump(new Date(Date.now() + 86_400_000)), 0);
    assert.equal(calls.length, n);

    status = 302;
    hooks.emit("transcription.ended", "tr:1", { recording: { slug: "c" } });
    assert.equal(await hooks.pump(), 0);
    assert.equal(calls.at(-1)!.event, "transcription.ended");
    assert.equal(calls.filter((c) => c.url.includes("10.2.2.2")).length, 0);
    const last = hooks.list()[0].lastDelivery!;
    assert.equal(last.pending, false);
    assert.match(last.error ?? "", /redirected/);
    const log = logged.join("");
    assert.match(log, /recording\.started to 127\.0\.0\.1:9 failed, attempt 1, retrying: HTTP 500/);
    assert.match(log, /recording\.started delivered to 127\.0\.0\.1:9 \(200\)/);
    assert.match(log, /recording\.ended to 127\.0\.0\.1:9 gave up after 1: HTTP 400/);
    assert.match(log, /transcription\.ended to 127\.0\.0\.1:9 gave up after 1: redirected \(302\)/);
    assert.equal(log.includes("/hook"), false);
    assert.equal(log.includes(made.secret), false);
  });
});

describe("through the admin API", () => {
  it("announces a new capture and a new transcript, and not what was already on disk or the join link", async (t) => {
    const cleanups: (() => unknown)[] = [];
    const hooks = { after: (fn: () => unknown) => cleanups.push(fn) };
    t.after(async () => { for (const f of cleanups.reverse()) await f(); });
    const out = tmpDir(hooks);
    const slug = "old-one";
    const dir = path.join(out, slug);
    mkdirSync(dir);
    writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ output: `${slug}.mp4`, outcome: "ended", parts: [] }));
    writeFileSync(path.join(dir, `${slug}.mp4`), "video");
    writeFileSync(path.join(dir, `${slug}.720p.mp4`), "small");
    writeFileSync(path.join(dir, "transcript.status.json"), JSON.stringify({ status: "done", finished: "2020-01-01T00:00:00.000Z", speakers: 2 }));

    const hits: { headers: IncomingHttpHeaders; body: string }[] = [];
    const sink = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => { hits.push({ headers: req.headers, body: Buffer.concat(chunks).toString("utf8") }); res.writeHead(200).end("ok"); });
    });
    await new Promise<void>((r) => sink.listen(0, "127.0.0.1", r));
    hooks.after(() => new Promise<void>((r) => sink.close(() => r())));
    const hookUrl = `http://127.0.0.1:${(sink.address() as AddressInfo).port}/hook`;

    const { app, base } = await startApp(hooks, out);
    for (let i = 0; i < 50 && !app.webhooks.seen("seeded:transcripts"); i++) await sleep(20);
    assert.equal(app.webhooks.seen("seeded:transcripts"), true);
    assert.equal(app.webhooks.seen("seeded:encoding"), true);

    await app.accounts.create({ email: "admin@example.com", role: "admin", password: "admin password 1" });
    await app.accounts.create({ email: "person@example.com", role: "user", password: "user password 1" });
    const admin = new Client(base);
    await admin.login("admin@example.com", "admin password 1");
    const user = new Client(base);
    await user.login("person@example.com", "user password 1");
    assert.equal((await user.post("/api/admin/webhooks", { label: "nope", url: hookUrl, events: ["recording.ended"] })).status, 403);
    assert.equal((await new Client(base).get("/api/admin/webhooks")).status, 401);

    const page = await admin.get("/admin");
    assert.equal(page.status, 200);
    assert.match(page.text, /href="#webhooks"/);
    assert.match(page.text, /Speakers separated/);

    const made = await admin.post("/api/admin/webhooks", { label: "Desk", url: hookUrl, events: ev });
    assert.equal(made.status, 201);
    const secret = made.json.secret as string;
    assert.ok(secret);
    assert.equal(JSON.stringify((await admin.get("/api/admin/webhooks")).json).includes(secret), false);
    const audit = JSON.stringify((await admin.get("/api/admin/audit")).json);
    assert.match(audit, /webhook.create/);
    assert.equal(audit.includes(secret), false);

    writeFileSync(path.join(dir, "transcript.status.json"), JSON.stringify({ status: "done", finished: "2026-11-28T04:00:00.000Z", speakers: 4 }));
    writeFileSync(path.join(dir, `${slug}.480p.mp4`), "smaller");
    const start = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const job = await admin.post("/api/admin/jobs", { link: "https://zoom.us/j/87093163922?pwd=s3cret-pass", start, slug: "council-x" });
    assert.equal(job.status, 201, JSON.stringify(job.json));
    app.checkTranscripts();
    const sent = await app.webhooks.pump();
    assert.ok(sent >= 1, `sent ${sent}`);
    for (let i = 0; i < 20 && hits.length < 4; i++) await sleep(25);
    const events = hits.map((h) => h.headers["x-minutes-event"]);
    assert.ok(events.includes("meeting.scheduled"), events.join(","));
    assert.ok(events.includes("transcription.ended"), events.join(","));
    assert.ok(events.includes("diarization.ended"), events.join(","));
    assert.ok(events.includes("encoding.ended"), events.join(","));
    const raw = hits.map((h) => h.body).join("\n");
    assert.doesNotMatch(raw, /s3cret-pass|pwd=|zoom\.us|87093163922/);
    assert.doesNotMatch(raw, /2020-01-01/);
    for (const h of hits) {
      const m = /^t=(\d+),v1=([0-9a-f]+)$/.exec(String(h.headers["x-minutes-signature"]));
      assert.ok(m, String(h.headers["x-minutes-signature"]));
      assert.equal(createHmac("sha256", secret).update(`${m[1]}.${h.body}`).digest("hex"), m[2]);
      assert.equal(h.headers["user-agent"], "minutes-webhooks/1");
    }
    const scheduled = JSON.parse(hits.find((h) => h.headers["x-minutes-event"] === "meeting.scheduled")!.body);
    assert.equal(scheduled.data.meeting.slug, "council-x");
    assert.equal(scheduled.data.meeting.embedUrl, "/embed/council-x?transcript=1");
    assert.equal(scheduled.data.capture.link, undefined);
    const diar = JSON.parse(hits.find((h) => h.headers["x-minutes-event"] === "diarization.ended")!.body);
    assert.equal(diar.data.recording.speakers, 4);
    const enc = JSON.parse(hits.find((h) => h.headers["x-minutes-event"] === "encoding.ended")!.body);
    assert.deepEqual(enc.data.recording.heights, [480, 720]);
    const before = hits.length;
    app.checkTranscripts();
    await app.webhooks.pump();
    await sleep(30);
    assert.equal(hits.length, before);

    const test = await admin.post(`/api/admin/webhooks/${made.json.webhook.id}/test`);
    assert.equal(test.status, 202);
    await app.webhooks.pump();
    assert.equal(hits.at(-1)!.headers["x-minutes-event"], "webhook.test");
    assert.equal((await admin.post("/api/admin/webhooks", { label: "bad", url: "ftp://example.com/hook", events: ["recording.ended"] })).status, 400);
    assert.equal((await admin.post("/api/admin/webhooks", { label: "", url: hookUrl, events: ["nope"] })).status, 400);
  });
});
