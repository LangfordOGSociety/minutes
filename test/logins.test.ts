/**
 * Saved sign-ins (Zoom, Teams): what a file may hold, what is ever told about it, and the admin routes to see whether each still works,
 * replace it with the file `minutes login` saved, or remove it.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { LoginCodes } from "../src/logincodes.js";
import { sendSignIn, uploadBase } from "../src/loginupload.js";
import { LoginFileError, describeState, loginKind, sanitizeState, teamsLogin, zoomLogin } from "../src/logins.js";
import { settledUrl, type CheckResult } from "../src/session.js";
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
    assert.equal(teamsLogin.signedIn("https://teams.live.com/gather?source=RWCNotSignedIn"), false);   // what a signed-out teams.live.com ends on
    assert.equal(teamsLogin.signInHost?.test("login.microsoftonline.com") && teamsLogin.signInHost?.test("login.live.com"), true);
    assert.equal(teamsLogin.signInHost?.test("teams.microsoft.com"), false);
    assert.equal(loginKind("teams"), teamsLogin);
    assert.equal(loginKind("webex"), undefined);
  });
});

describe("where a check settles", () => {
  // A fake clock and a page whose address changes over time.
  const page = (steps: [number, string][]) => {
    let t = 0;
    const url = () => [...steps].reverse().find(([at]) => t >= at)![1];
    return { url, o: { now: () => t, wait: async (ms: number) => { t += ms; }, maxMs: 30_000, stepMs: 1_000 }, time: () => t };
  };
  const AUTH = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=x";

  it("a signed-in Teams that bounces through Microsoft's sign-in (seen 2026-12-23) settles back in the app", async () => {
    const p = page([[0, AUTH], [6_000, "https://teams.microsoft.com/v2/authv2"], [7_000, "https://teams.microsoft.com/v2/"]]);
    const u = await settledUrl(p.url, teamsLogin, p.o);
    assert.equal(teamsLogin.signedIn(u), true, u);
    assert.ok(p.time() < 10_000, "stops looking as soon as it is signed in");
  });

  it("signed out stays on the sign-in page and is still not signed in after the wait; already in the app = no wait", async () => {
    const out = page([[0, AUTH]]);
    assert.equal(teamsLogin.signedIn(await settledUrl(out.url, teamsLogin, out.o)), false);
    assert.equal(out.time(), 30_000);
    const zoomOut = page([[0, "https://zoom.us/signin"]]);
    assert.equal(zoomLogin.signedIn(await settledUrl(zoomOut.url, zoomLogin, zoomOut.o)), false);
    const inApp = page([[0, "https://teams.microsoft.com/v2/"]]);
    await settledUrl(inApp.url, teamsLogin, inApp.o);
    assert.equal(inApp.time(), 0);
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

describe("handing a sign-in over with a one-time code", () => {
  it("codes work once, only for their sign-in, and expire", () => {
    const c = new LoginCodes();
    const a = c.issue("teams", 1_000);
    assert.match(a.code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    assert.equal(c.peek(a.code.toLowerCase().replace(/-/g, " "), 2_000), "teams", "case, dashes and spaces don't matter");
    assert.equal(c.peek("AAAA-AAAA-AAAA", 2_000), null);
    c.burn(a.code);
    assert.equal(c.peek(a.code, 2_000), null, "used up");
    const b = c.issue("zoom", 1_000);
    assert.equal(c.peek(b.code, 1_000 + 10 * 60_000 + 1), null, "ten minutes");
  });

  it("only https addresses (or this computer) receive a session", () => {
    assert.equal(uploadBase("https://minutes.example.org/admin"), "https://minutes.example.org");
    assert.equal(uploadBase("http://localhost:8080"), "http://localhost:8080");
    for (const bad of ["http://minutes.example.org", "ftp://x.example", "nope", "https://u:p@minutes.example.org"]) assert.throws(() => uploadBase(bad), bad);
  });

  async function world(t: TestContext) {
    const cleanups: (() => unknown)[] = [];
    t.after(async () => { for (const f of cleanups.reverse()) await f(); });
    const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
    const out = path.join(tmpDir(hooks), "rec");
    mkdirSync(out, { recursive: true });
    const checker = async (): Promise<CheckResult> => ({ state: "ok", detail: "signed in" });
    const { app, base } = await startApp(hooks, out, { auth: path.join(tmpDir(hooks), "zoom-auth.json"), session: { refreshMs: 86_400_000, preflightMs: 0, notifyUrl: null, checker } });
    await app.accounts.create({ email: "admin@example.com", role: "admin", password: "admin password 1" });
    const admin = new Client(base);
    await admin.login("admin@example.com", "admin password 1");
    return { app, base, out, admin, teamsFile: path.join(out, ".auth", "teams-auth.json"), file: (name: string) => { const f = path.join(tmpDir(hooks), name); return f; } };
  }

  it("an admin asks for a code; the command posts the saved session with it; the code then stops working", async (t) => {
    const { base, admin, teamsFile, file } = await world(t);
    const made = await admin.post("/api/admin/sessions/teams/code");
    assert.equal(made.status, 200, JSON.stringify(made.json));
    assert.match(made.json.command, new RegExp(`^minutes login --platform teams --to ${base.replace(/[.]/g, "\\.")} --code ${made.json.code}$`));
    const f = file("saved.json");
    writeFileSync(f, JSON.stringify({ cookies: [cookie(".login.microsoftonline.com", "m"), cookie(".google.com", "g")], origins: [] }));
    const sent = await sendSignIn(base, made.json.code, f);
    assert.deepEqual([sent.ok, sent.message], [true, "Microsoft Teams sent: ok (signed in)"]);
    assert.ok(!readFileSync(teamsFile, "utf8").includes("google"));
    const again = await sendSignIn(base, made.json.code, f);
    assert.equal(again.ok, false); assert.match(again.message, /wrong or has expired/);
    const audit = JSON.stringify((await admin.get("/api/admin/audit")).json);
    assert.match(audit, /one-time code/); assert.doesNotMatch(audit, /SECRET|google/);
  });

  it("a check slower than the wait answers \"still checking\", never the previous file's state; the check still lands", async (t) => {
    const cleanups: (() => unknown)[] = [];
    t.after(async () => { for (const f of cleanups.reverse()) await f(); });
    const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
    const out = path.join(tmpDir(hooks), "rec");
    mkdirSync(out, { recursive: true });
    let calls = 0, release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    // The first check (the old file) says expired; the one of the sent file is slow, then ok.
    const checker = async (): Promise<CheckResult> => (++calls === 1 ? { state: "expired", detail: "old file" } : (await slow, { state: "ok", detail: "signed in" }));
    const { app, base } = await startApp(hooks, out, { auth: path.join(tmpDir(hooks), "zoom-auth.json"), uploadCheckWaitMs: 50,
      session: { refreshMs: 86_400_000, preflightMs: 0, notifyUrl: null, checker } });
    await app.accounts.create({ email: "admin@example.com", role: "admin", password: "admin password 1" });
    const admin = new Client(base);
    await admin.login("admin@example.com", "admin password 1");
    const old = path.join(tmpDir(hooks), "old.json");
    writeFileSync(old, JSON.stringify({ cookies: [cookie(".microsoft.com", "old")], origins: [] }));
    assert.equal((await admin.post("/api/admin/sessions/teams/upload", { state: JSON.parse(readFileSync(old, "utf8")) })).status, 200);
    const made = await admin.post("/api/admin/sessions/teams/code");
    const f = path.join(tmpDir(hooks), "new.json");
    writeFileSync(f, JSON.stringify({ cookies: [cookie(".login.microsoftonline.com", "new")], origins: [] }));
    const sent = await sendSignIn(base, made.json.code, f);
    assert.deepEqual([sent.ok, sent.message], [true, "Microsoft Teams sent: saved (still checking it, see the Sign-ins tab)"]);
    release();
    for (let i = 0; i < 50 && calls < 2; i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 20));
    const view = (await admin.get("/api/admin/sessions")).json as { id: string; state: string }[] | { sessions: { id: string; state: string }[] };
    const list = Array.isArray(view) ? view : view.sessions;
    assert.equal(list.find((x) => x.id === "teams")?.state, "ok");
  });

  it("a wrong code is refused, counted, and locks the address out after ten", async (t) => {
    const { base, teamsFile, file } = await world(t);
    const f = file("x.json");
    writeFileSync(f, JSON.stringify({ cookies: [cookie(".microsoft.com")], origins: [] }));
    for (let i = 0; i < 10; i++) assert.equal((await sendSignIn(base, `AAAA-AAAA-${String(1000 + i)}`, f)).ok, false);
    const r = await fetch(base + "/api/sessions/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: "AAAA-AAAA-AAAA", state: {} }) });
    assert.equal(r.status, 429);
    assert.equal(existsSync(teamsFile), false);
  });

  it("a file for the wrong platform is refused and keeps the code usable", async (t) => {
    const { base, admin, file } = await world(t);
    const made = await admin.post("/api/admin/sessions/teams/code");
    const bad = file("zoomy.json");
    writeFileSync(bad, JSON.stringify({ cookies: [cookie(".zoom.us")], origins: [] }));
    assert.match((await sendSignIn(base, made.json.code, bad)).message, /no Microsoft Teams cookies/);
    const good = file("ok.json");
    writeFileSync(good, JSON.stringify({ cookies: [cookie(".microsoft.com")], origins: [] }));
    assert.equal((await sendSignIn(base, made.json.code, good)).ok, true);
  });

  it("only an admin can ask for a code", async (t) => {
    const { base, app } = await world(t);
    await app.accounts.create({ email: "u@example.com", role: "user", password: "user password 12" });
    const u = new Client(base);
    await u.login("u@example.com", "user password 12");
    assert.equal((await u.post("/api/admin/sessions/teams/code")).status, 403);
    assert.equal((await new Client(base).post("/api/admin/sessions/teams/code")).status, 401);
  });
});
