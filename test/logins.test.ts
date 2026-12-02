/**
 * Saved sign-ins (Zoom, Teams): what a file may hold, what is ever told about it, and the admin routes to see whether each still works,
 * replace it with the file `minutes login` saved, or remove it.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { LoginFileError, describeState, loginKind, sanitizeState, teamsLogin, zoomLogin } from "../src/logins.js";
import type { CheckResult } from "../src/session.js";
import { tmpDir, type HasAfter } from "./helpers.js";
import { Client, startApp } from "./server.js";

const cookie = (domain: string, name = "c", expires = -1) => ({ name, value: "SECRET-" + name, domain, path: "/", expires, httpOnly: true, secure: true, sameSite: "Lax" });

describe("what a sign-in file may hold", () => {
  it("keeps only the platform's own cookies and origins, and says how many were left out", () => {
    const r = sanitizeState(teamsLogin, { cookies: [cookie(".login.microsoftonline.com", "a"), cookie("teams.microsoft.com", "b"), cookie(".google.com", "x")],
      origins: [{ origin: "https://teams.microsoft.com", localStorage: [] }, { origin: "https://evil.example", localStorage: [] }] });
    assert.deepEqual([r.kept, r.dropped, (r.state.origins as unknown[]).length], [2, 1, 1]);
    assert.ok(!JSON.stringify(r.state).includes("google"));
  });
  it("refuses what isn't a saved sign-in, and a file for another platform", () => {
    for (const bad of [null, "x", [], {}, { cookies: "no" }, { cookies: [] }]) assert.throws(() => sanitizeState(teamsLogin, bad), LoginFileError);
    assert.throws(() => sanitizeState(teamsLogin, { cookies: [cookie(".zoom.us")] }), /no Microsoft Teams cookies/);
    assert.throws(() => sanitizeState(zoomLogin, { cookies: [cookie(".microsoft.com")] }), /no Zoom cookies/);
    assert.throws(() => sanitizeState(zoomLogin, { cookies: [cookie("evilzoom.us")] }), LoginFileError, "a look-alike host is not zoom.us");
  });
  it("describes a file by counts and dates only", (t) => {
    const f = path.join(tmpDir(t), "s.json");
    writeFileSync(f, JSON.stringify({ cookies: [cookie(".zoom.us", "a", 2_000_000_000), cookie(".zoom.us", "b", 1_900_000_000), cookie(".zoom.us", "c")], origins: [] }));
    const d = describeState(f);
    assert.deepEqual([d.present, d.cookies, d.expiresAt], [true, 3, new Date(1_900_000_000_000).toISOString()]);
    assert.ok(!JSON.stringify(d).includes("SECRET"));
    assert.equal(describeState(path.join(tmpDir(t), "none.json")).present, false);
  });
  it("tells a signed-in Teams page from the Microsoft sign-in page", () => {
    assert.equal(teamsLogin.signedIn("https://teams.microsoft.com/v2/"), true);
    assert.equal(teamsLogin.signedIn("https://login.microsoftonline.com/common/oauth2/authorize"), false);
    assert.equal(teamsLogin.signedIn("https://teams.microsoft.com/login"), false);
    assert.equal(loginKind("teams"), teamsLogin);
    assert.equal(loginKind("webex"), undefined);
  });
});

describe("the sign-ins in the admin area", () => {
  async function world(t: TestContext, check: (f: string) => CheckResult["state"] = () => "ok") {
    const cleanups: (() => unknown)[] = [];
    t.after(async () => { for (const f of cleanups.reverse()) await f(); });
    const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
    const out = path.join(tmpDir(hooks), "rec");
    mkdirSync(out, { recursive: true });
    const zoomFile = path.join(tmpDir(hooks), "zoom-auth.json");
    const calls: string[] = [];
    const checker = async (file: string, kind: { id: string }): Promise<CheckResult> => { calls.push(kind.id); const state = check(file); return { state, detail: state === "ok" ? "signed in" : "sent to the sign-in page" }; };
    const { app, base } = await startApp(hooks, out, { auth: zoomFile, session: { refreshMs: 86_400_000, preflightMs: 0, notifyUrl: null, checker } });
    await app.accounts.create({ email: "admin@example.com", role: "admin", password: "admin password 1" });
    await app.accounts.create({ email: "user@example.com", role: "user", password: "user password 12" });
    const admin = new Client(base);
    await admin.login("admin@example.com", "admin password 1");
    return { app, base, out, zoomFile, admin, calls, teamsFile: path.join(out, ".auth", "teams-auth.json") };
  }

  it("lists Zoom and Teams with their state, never a value, and only to admins", async (t) => {
    const { base, admin, zoomFile } = await world(t);
    writeFileSync(zoomFile, JSON.stringify({ cookies: [cookie(".zoom.us", "z", 2_000_000_000)], origins: [] }));
    const list = await admin.get("/api/admin/sessions");
    assert.equal(list.status, 200);
    const [zoom, teams] = list.json;
    assert.deepEqual([zoom.id, teams.id, zoom.optional, teams.optional], ["zoom", "teams", false, true]);
    assert.equal(zoom.file.present, true); assert.equal(zoom.file.cookies, 1);
    assert.equal(teams.file.present, false);
    assert.match(teams.command, /minutes login --platform teams/);
    assert.doesNotMatch(JSON.stringify(list.json), /SECRET|value/);
    const user = new Client(base);
    await user.login("user@example.com", "user password 12");
    assert.equal((await user.get("/api/admin/sessions")).status, 403);
    assert.equal((await new Client(base).get("/api/admin/sessions")).status, 401);
  });

  it("replaces a sign-in with an uploaded file: reduced to the platform's cookies, written private, checked, audited without content", async (t) => {
    const { admin, calls, teamsFile } = await world(t);
    const up = await admin.post("/api/admin/sessions/teams/upload", { state: { cookies: [cookie(".login.microsoftonline.com", "m"), cookie(".google.com", "g")], origins: [] } });
    assert.equal(up.status, 200, JSON.stringify(up.json));
    assert.equal(up.json.state, "ok");
    assert.equal(up.json.file.cookies, 1, "the Google cookie was left out");
    assert.equal(existsSync(teamsFile), true);
    assert.equal(statSync(teamsFile).mode & 0o777, 0o600);
    assert.ok(!readFileSync(teamsFile, "utf8").includes("google"));
    assert.deepEqual(calls, ["teams"], "checked at once");
    const audit = JSON.stringify((await admin.get("/api/admin/audit?action=login.upload")).json);
    assert.match(audit, /login\.upload/);
    assert.doesNotMatch(audit, /SECRET|microsoftonline/);
    // Garbage and the wrong platform's file are refused with a reason; nothing is written over a good file.
    const before = readFileSync(teamsFile, "utf8");
    const bad = await admin.post("/api/admin/sessions/teams/upload", { state: { cookies: [cookie(".zoom.us")] } });
    assert.equal(bad.status, 400); assert.match(bad.json.error, /no Microsoft Teams cookies/);
    assert.equal((await admin.post("/api/admin/sessions/teams/upload", { state: "nope" })).status, 400);
    assert.equal(readFileSync(teamsFile, "utf8"), before);
    assert.equal((await admin.post("/api/admin/sessions/webex/upload", { state: {} })).status, 404);
  });

  it("checks one now and removes one", async (t) => {
    const { admin, teamsFile, calls } = await world(t, () => "expired");
    await admin.post("/api/admin/sessions/teams/upload", { state: { cookies: [cookie(".microsoft.com")], origins: [] } });
    const c = await admin.post("/api/admin/sessions/teams/check", {});
    assert.equal(c.status, 200); assert.equal(c.json.state, "expired");
    assert.ok(calls.length >= 2);
    const del = await admin.req("DELETE", "/api/admin/sessions/teams");
    assert.equal(del.status, 200);
    assert.equal(existsSync(teamsFile), false);
    assert.equal(del.json.file.present, false);
    assert.equal((await admin.req("DELETE", "/api/admin/sessions/teams")).status, 404, "nothing left to remove");
    assert.match(JSON.stringify((await admin.get("/api/admin/audit")).json), /login\.remove/);
  });

  it("gives each capture its own platform's sign-in file", async (t) => {
    const { app, zoomFile, teamsFile } = await world(t);
    const authFor = (app.sched as unknown as { o: { authFor: (id: string) => string | null } }).o.authFor;
    assert.equal(authFor("zoom"), zoomFile);
    assert.equal(authFor("teams"), null, "no Teams sign-in saved: the recorder joins as a guest");
    mkdirSync(path.dirname(teamsFile), { recursive: true });
    writeFileSync(teamsFile, "{}");
    assert.equal(authFor("teams"), teamsFile);
  });
});
