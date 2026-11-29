/**
 * What the architecture review (docs/architecture-review.md) asked for in the request path: validators and a cache
 * for the public media, a sitemap built once per snapshot, a paged /api/recordings, and the encode/transcribe backlog.
 */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { fixtures, makeRecording } from "./fixtures.js";
import { tmpDir, type HasAfter } from "./helpers.js";
import { Client, startApp } from "./server.js";

async function setup(t: TestContext, extra: Record<string, unknown> = {}) {
  const cleanups: (() => unknown)[] = [];
  t.after(async () => { for (const f of cleanups.reverse()) await f(); });
  const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
  const out = path.join(tmpDir(hooks), "rec");
  const { app, base } = await startApp(hooks, out, extra);
  fixtures(app, out);
  await app.accounts.create({ email: "admin@example.com", role: "admin", password: "admin password 1" });
  const admin = new Client(base);
  await admin.login("admin@example.com", "admin password 1");
  return { app, out, base, admin, pub: new Client(base) };
}

describe("architecture review: the request path", () => {
  it("public media can be kept for an hour and revalidated; transcripts and the admin's copy are asked about each time", async (t) => {
    const { pub, admin } = await setup(t);
    const mp4 = await pub.req("GET", "/media/council-a/council-a.mp4");
    assert.equal(mp4.status, 200);
    assert.equal(mp4.headers.get("cache-control"), "public, max-age=3600");
    const etag = mp4.headers.get("etag")!, modified = mp4.headers.get("last-modified")!;
    assert.match(etag, /^W\/"[0-9a-f]+-[0-9a-f]+"$/);
    assert.ok(modified);
    // Asked again: unchanged is a 304 with no body, by ETag or by date.
    const again = await fetch(new URL("/media/council-a/council-a.mp4", pub.base), { headers: { "if-none-match": etag } });
    assert.equal(again.status, 304);
    assert.equal((await again.arrayBuffer()).byteLength, 0);
    assert.equal((await fetch(new URL("/media/council-a/council-a.mp4", pub.base), { headers: { "if-modified-since": modified } })).status, 304);
    assert.equal((await fetch(new URL("/media/council-a/council-a.mp4", pub.base), { headers: { "if-none-match": 'W/"nope"' } })).status, 200);
    // A Range request is always answered, never a 304.
    const range = await fetch(new URL("/media/council-a/council-a.mp4", pub.base), { headers: { range: "bytes=0-9", "if-none-match": etag } });
    assert.equal(range.status, 206);
    // A transcript can change: revalidated every time. The admin's media is never shared.
    assert.equal((await pub.req("GET", "/media/council-a/council-a.vtt")).headers.get("cache-control"), "no-cache");
    assert.equal((await admin.req("GET", "/admin/media/council-a/council-a.mp4")).headers.get("cache-control"), "no-cache");
  });

  it("the sitemap lists the visible meetings, is the same between requests, and a hide shows at once", async (t) => {
    const { pub, admin, app } = await setup(t, { snapshotMs: 600_000, publicUrl: "https://minutes.example.org" });
    const first = await pub.get("/sitemap.xml");
    assert.equal(first.status, 200);
    assert.match(first.text, /<loc>https:\/\/minutes\.example\.org\/m\/council-a<\/loc>/);
    assert.equal((await pub.get("/sitemap.xml")).text, first.text);
    const mid = app.sched.list().find((j) => j.slug === "council-a")!.meetingRef;
    assert.equal((await admin.post(`/api/admin/meetings/${mid}/hide`)).status, 200);
    assert.doesNotMatch((await pub.get("/sitemap.xml")).text, /\/m\/council-a</);
  });

  it("/api/recordings pages when asked, with the total; without limit it is every public recording as before", async (t) => {
    const { pub } = await setup(t);
    const all = await pub.get("/api/recordings");
    assert.ok(all.json.length >= 2);
    const page = await pub.req("GET", "/api/recordings?limit=1&offset=1");
    assert.equal(page.status, 200);
    assert.equal(JSON.parse(page.text).length, 1);
    assert.equal(page.headers.get("x-total-count"), String(all.json.length));
    assert.equal(JSON.parse(page.text)[0].slug, all.json[1].slug);
    assert.equal(JSON.parse((await pub.req("GET", "/api/recordings?limit=1&offset=99")).text).length, 0);
  });

  it("the admin's backlog counts what waits for the transcriber and the encoder, and needs an admin", async (t) => {
    const { pub, admin, out } = await setup(t);
    assert.equal((await pub.get("/api/admin/backlog")).status, 401);
    const before = (await admin.get("/api/admin/backlog")).json;
    assert.deepEqual(Object.keys(before).sort(), ["copies", "transcripts"]);
    assert.deepEqual(Object.keys(before.transcripts).sort(), ["failed", "oldestWaiting", "waiting", "working"]);
    // A finished recording the transcriber hasn't started on.
    makeRecording(out, "backlog-x", { video: true });
    for (const f of ["backlog-x.transcript.json", "transcript.status.json"]) rmSync(path.join(out, "backlog-x", f));
    const after = (await admin.get("/api/admin/backlog")).json;
    assert.equal(after.transcripts.waiting, before.transcripts.waiting + 1);
    assert.equal(after.transcripts.oldestWaiting, "2026-11-24T01:30:00.000Z");
    // One being made, and one that failed.
    makeRecording(out, "backlog-y", { video: true });
    await import("node:fs").then((fs) => fs.writeFileSync(path.join(out, "backlog-y", "transcript.status.json"), JSON.stringify({ status: "running", progress: 10 })));
    makeRecording(out, "backlog-z", { video: true });
    await import("node:fs").then((fs) => fs.writeFileSync(path.join(out, "backlog-z", "transcript.status.json"), JSON.stringify({ status: "failed" })));
    const last = (await admin.get("/api/admin/backlog")).json;
    assert.equal(last.transcripts.working, before.transcripts.working + 1);
    assert.equal(last.transcripts.failed, before.transcripts.failed + 1);
  });
});
