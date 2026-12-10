/** `minutes ctl`: start, stop and restart captures over the control socket. */
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { Audit } from "../src/audit.js";
import { ctlHandler, ctlRequest, listenCtl } from "../src/ctl.js";
import { openDb } from "../src/db.js";
import { Scheduler } from "../src/jobs.js";
import { inDays, tmpDir } from "./helpers.js";

const LINK = "https://zoom.us/j/87093163922?pwd=429539";

describe("minutes ctl", () => {
  it("lists, stops, restarts and starts captures; each change is audited; the socket is private", async (t: TestContext) => {
    const out = tmpDir(t);
    const db = openDb(path.join(out, "minutes.db"));
    t.after(() => db.close());
    const s = new Scheduler({ out, entry: "/nonexistent/index.js", auth: null, defaultName: "Recorder", leadMs: 0, noShowMs: 30 * 60_000, maxConcurrent: 1, width: 8, height: 8 }, db);
    const audit = new Audit(db);
    const sock = path.join(out, "c.sock");
    const server = await listenCtl(sock, ctlHandler(s, audit));
    t.after(() => { server.close(); });
    assert.equal(statSync(sock).mode & 0o777, 0o600);

    const j = s.add({ link: LINK, start: inDays(1), slug: "council", name: "Rec" });
    let r = await ctlRequest(sock, "GET", "/jobs");
    assert.deepEqual(r.body.jobs.map((x: any) => [x.slug, x.status]), [["council", "scheduled"]]);
    assert.ok(!JSON.stringify(r.body).includes("zoom.us"), "no link in the output");

    // A scheduled capture can't be restarted; stop it by folder name, then restart gives the next attempt.
    r = await ctlRequest(sock, "POST", "/restart", { ref: "council" });
    assert.equal(r.status, 409);
    r = await ctlRequest(sock, "POST", "/stop", { ref: "council" });
    assert.deepEqual([r.status, r.body.job.status], [200, "cancelled"]);
    r = await ctlRequest(sock, "POST", "/restart", { ref: j.id });
    assert.deepEqual([r.status, r.body.job.slug, r.body.job.status], [200, "council-2", "scheduled"]);
    r = await ctlRequest(sock, "POST", "/stop", { ref: "nope" });
    assert.equal(r.status, 404);

    // start: a meeting with no active capture
    s.cancel(r.body.job?.id ?? s.jobBySlug("council-2")!.id);
    const m = s.meetings.get(j.meetingRef)!;
    r = await ctlRequest(sock, "POST", "/start", { ref: m.slug });
    assert.deepEqual([r.status, r.body.job.slug], [200, "council-3"]);
    r = await ctlRequest(sock, "POST", "/start", { ref: m.slug });
    assert.equal(r.status, 409);                                                       // already scheduled

    const actions = audit.list({ limit: 20 }).map((e: any) => e.action + ":" + e.actor);
    assert.ok(actions.includes("job.cancel:ctl") && actions.includes("job.retry:ctl") && actions.includes("job.create:ctl"), actions.join());
  });
});
