import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { accessLine } from "../src/accesslog.js";
import { tmpDir, type HasAfter } from "./helpers.js";
import { Client, startApp } from "./server.js";

describe("access log with the User-Agent", () => {
  const e = { method: "GET", path: "/api/changes?limit=60&q=secret", route: "/api/changes", audience: "public" as const, status: 200, ms: 12.4, ip: "192.168.1.138", ua: "Mozilla/5.0 (X11; Linux) Chrome/130", now: new Date("2026-11-29T21:00:00Z") };
  it("is one logfmt line: no query string, UA cleaned and capped, a missing UA as a dash", () => {
    assert.equal(accessLine(e), 'ts=2026-11-29T21:00:00.000Z level=info component=access method=GET path="/api/changes" route="/api/changes" audience=public status=200 ms=12 ip=192.168.1.138 ua="Mozilla/5.0 (X11; Linux) Chrome/130"\n');
    assert.match(accessLine({ ...e, ua: undefined }), / ua="-"\n$/);
    const nasty = accessLine({ ...e, ua: 'evil"\nforged=line\\' + "x".repeat(500) });
    assert.equal(nasty.split("\n").length, 2, "one line, however the UA tries to break out");
    assert.doesNotMatch(nasty, /evil"|\\/);
    assert.ok(nasty.length < 600);
  });
  it("never logs a secret path: the alert stop link is its route", () => {
    const l = accessLine({ ...e, path: "/alerts/0123456789abcdef0123456789abcdef/stop", route: "/alerts/:token/stop" });
    assert.match(l, /path="\/alerts\/:token\/stop"/); assert.doesNotMatch(l, /0123456789abcdef/);
    const api = accessLine({ ...e, path: "/api/alerts/0123456789abcdef0123456789abcdef", route: "/api/alerts" });
    assert.match(api, /path="\/api\/alerts\/:token"/);
    assert.doesNotMatch(api, /0123456789abcdef/);
  });
});

describe("the server writes it only when asked", () => {
  async function run(logUserAgent: boolean, t: import("node:test").TestContext) {
    const cleanups: (() => unknown)[] = [];
    t.after(async () => { for (const f of cleanups.reverse()) await f(); });
    const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
    const { base } = await startApp(hooks, path.join(tmpDir(hooks), "rec"), { logUserAgent });
    const lines: string[] = [];
    const orig = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((c: unknown, ...a: unknown[]) => { if (typeof c === "string" && c.includes("component=access")) lines.push(c); return (orig as (...x: unknown[]) => boolean)(c, ...a); }) as typeof process.stderr.write;
    t.after(() => { process.stderr.write = orig; });
    await fetch(`${base}/api/changes?limit=5&q=hunter2`, { headers: { "user-agent": "unit-test-agent/1.0", cookie: "session=SECRET", authorization: "Bearer mnt_x" } });
    await new Client(base).get("/m/nothing-here");
    await new Promise((r) => setTimeout(r, 50));
    return lines;
  }
  it("LOG_USER_AGENT on: a line per request with the UA, the status and the client address, and nothing private", async (t) => {
    const lines = await run(true, t);
    assert.equal(lines.length, 2);
    assert.match(lines[0], /method=GET path="\/api\/changes" route="\/api\/changes" audience=public status=200 ms=\d+ ip=127\.0\.0\.1 ua="unit-test-agent\/1\.0"/);
    assert.match(lines[1], /path="\/m\/nothing-here" route="\/m\/:slug" .* status=404 /);
    assert.doesNotMatch(lines.join(""), /hunter2|SECRET|Bearer|mnt_x/);
  });
  it("off by default: no access lines at all", async (t) => {
    assert.deepEqual(await run(false, t), []);
  });
});
