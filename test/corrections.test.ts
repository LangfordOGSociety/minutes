/**
 * Word corrections per municipality: "Lankford" -> "Langford" wherever the transcript is served (page, search, MCP, downloads), never in the
 * transcriber's files, never in a speaker's name, never for another municipality.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { CorrectionError, Corrections, compileRules, fixFile, fixSegments } from "../src/corrections.js";
import { openDb } from "../src/db.js";
import { fixtures } from "./fixtures.js";
import { tmpDir, type HasAfter } from "./helpers.js";
import { Client, startApp } from "./server.js";

describe("applying rules", () => {
  const fix = compileRules([{ from: "Lankford", to: "Langford" }, { from: "city  of Lank ford", to: "City of Langford" }, { from: "Counselor", to: "Councillor" }])!;
  it("whole words only, any capitals, a possessive keeps its ending, capitals stay capitals", () => {
    assert.equal(fix("The mayor of Lankford said lankford's mayor, LANKFORD."), "The mayor of Langford said Langford's mayor, LANGFORD.");
    assert.equal(fix("Lankfords and Lankford2 and Lankford_x and xLankford"), "Lankfords and Lankford2 and Lankford_x and xLankford");   // never inside a longer word
    assert.equal(fix("Counselor Guiry"), "Councillor Guiry");
    assert.equal(fix("welcome to the CITY OF LANK FORD"), "welcome to the CITY OF LANGFORD", "a phrase matches over any spacing, longest first");
    assert.equal(compileRules([]), null);
  });
  it("is one pass: a replacement is never matched again, so rules cannot chain or loop", () => {
    const f = compileRules([{ from: "a", to: "b" }, { from: "b", to: "a" }])!;
    assert.equal(f("a b"), "b a");
    assert.equal(compileRules([{ from: "Langford", to: "Langford City" }])!("Langford"), "Langford City");
  });
  it("changes the words of each format and leaves labels, times and headers alone", () => {
    const w = { key: "k", stamp: 1, text: fix };
    const json = JSON.parse(fixFile("json", JSON.stringify({ segments: [{ start: 1, text: " Lankford council.", label: "Pat Lankford" }, { start: 2, text: "Ok." }] }), w));
    assert.deepEqual(json.segments.map((s: { text: string }) => s.text), [" Langford council.", "Ok."]);
    assert.equal(json.segments[0].label, "Pat Lankford");
    assert.equal(json.words_corrected, true);
    assert.equal(JSON.parse(fixFile("json", JSON.stringify({ segments: [{ start: 1, text: "Ok." }] }), w)).words_corrected, undefined);
    assert.equal(fixFile("txt", "[00:00:01] Pat Lankford:\nLankford council.\n", w), "[00:00:01] Pat Lankford:\nLangford council.\n");
    assert.equal(fixFile("vtt", "WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\n<v Pat Lankford>Lankford council.\n", w), "WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\n<v Pat Lankford>Langford council.\n");
    assert.equal(fixFile("srt", "1\n00:00:01,000 --> 00:00:03,000\nPat Lankford: Lankford council\nin Lankford.\n", w), "1\n00:00:01,000 --> 00:00:03,000\nPat Lankford: Langford council\nin Langford.\n");
    assert.equal(fixFile("srt", "x", null), "x");
    assert.deepEqual(fixSegments([{ text: "Lankford" }, { text: undefined }], w), [{ text: "Langford" }, { text: undefined }]);
  });
});

describe("the rules", () => {
  function world(t: TestContext) { const db = openDb(path.join(tmpDir(t), "x.db")); t.after(() => db.close()); return new Corrections(db); }
  it("are kept per municipality, validated, and change what is applied when they change", (t) => {
    const c = world(t);
    assert.equal(c.fixFor("langford"), null);
    const a = c.add("langford", "  Lankford ", "Langford", "admin@example.com");
    assert.deepEqual([a.from, a.to, a.by], ["Lankford", "Langford", "admin@example.com"]);
    const before = c.fixFor("langford")!;
    assert.equal(before.text("Lankford"), "Langford");
    assert.equal(c.fixFor("saanich"), null, "another municipality is not touched");
    c.add("langford", "Counselor", "Councillor", null);
    assert.notEqual(c.fixFor("langford")!.key, before.key);
    assert.notEqual(c.fixFor("langford")!.stamp, before.stamp);
    assert.deepEqual(c.list("langford").map((r) => r.from), ["Counselor", "Lankford"]);
    assert.throws(() => c.add("langford", "lankford", "Other", null), /already has a replacement/);   // case-insensitive duplicate
    c.add("saanich", "Lankford", "Saanich", null);                                                     // the same word may differ per municipality
    for (const [s, f, t2, re] of [["Bad Scope", "a", "b", /municipality/], ["langford", "", "b", /empty/], ["langford", "a", "", /empty/], ["langford", "...", "b", /letter or a number/],
      ["langford", "a", "a", /same as/], ["langford", "x".repeat(61), "b", /over 60/], ["langford", "a<b", "c", /can't contain/], ["langford", 5, "c", /must be text/]] as const) {
      assert.throws(() => c.add(s, f, t2, null), (e: unknown) => e instanceof CorrectionError && re.test(e.message), `${s} ${f} ${t2}`);
    }
    c.remove(a.id);
    assert.equal(c.fixFor("langford")!.text("Lankford"), "Lankford");
    assert.throws(() => c.remove(a.id), /no such correction/);
  });
});

async function setup(t: TestContext) {
  const cleanups: (() => unknown)[] = [];
  t.after(async () => { for (const f of cleanups.reverse()) await f(); });
  const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
  const out = path.join(tmpDir(hooks), "rec");
  const { app, base } = await startApp(hooks, out);
  fixtures(app, out);
  const d = path.join(out, "council-a");
  const tf = path.join(d, "council-a.transcript.json");
  writeFileSync(tf, JSON.stringify({ model: "m", segments: [
    { start: 1, end: 4, text: " Welcome to Lankford.", label: "Speaker 1" }, { start: 5, end: 8, text: " Roll call.", label: "Speaker 1" }] }));
  writeFileSync(path.join(d, "council-a.txt"), "[00:00:01] Speaker 1:\nWelcome to Lankford.\nRoll call.\n");
  await app.accounts.create({ email: "admin@example.com", role: "admin", password: "admin password 1", verified: true });
  await app.accounts.create({ email: "reader@example.com", role: "user", password: "reader password 1", verified: true });
  const as = async (e: string, p: string) => { const c = new Client(base); assert.equal((await c.login(e, p)).status, 200); return c; };
  return { app, out, d, tf, admin: await as("admin@example.com", "admin password 1"), reader: await as("reader@example.com", "reader password 1"), pub: new Client(base) };
}

describe("corrections through the server", () => {
  it("an admin adds one; the page's transcript, the downloads and search show it; the files on disk do not; removing it brings the words back", async (t) => {
    const { app, d, tf, admin, reader, pub } = await setup(t);
    const raw = readFileSync(tf, "utf8");
    assert.equal((await pub.get("/api/admin/corrections")).status, 401);
    assert.equal((await reader.get("/api/admin/corrections")).status, 403);
    assert.equal((await reader.post("/api/admin/corrections", { scope: "council", from: "Lankford", to: "Langford" })).status, 403);
    assert.match((await admin.get("/admin/words")).text, /Word corrections/);
    assert.equal((await pub.get("/admin/words")).status, 302);

    assert.match((await pub.get("/media/council-a/council-a.transcript.json")).text, /Lankford/);
    assert.equal((await admin.post("/api/admin/corrections", { scope: "council", from: "", to: "x" })).status, 400);
    const made = await admin.post("/api/admin/corrections", { scope: "council", from: "Lankford", to: "Langford" });
    assert.equal(made.status, 201, made.text);
    assert.equal((await admin.post("/api/admin/corrections", { scope: "council", from: "lankford", to: "Other" })).status, 409);
    assert.deepEqual((await admin.get("/api/admin/corrections?scope=council")).json.rules.map((r: { from: string }) => r.from), ["Lankford"]);

    const json = (await pub.get("/media/council-a/council-a.transcript.json")).json;
    assert.equal(json.segments[0].text, " Welcome to Langford.");
    assert.equal(json.words_corrected, true);
    assert.match((await pub.get("/media/council-a/council-a.txt")).text, /Welcome to Langford\./);
    assert.equal(readFileSync(tf, "utf8"), raw, "the transcriber's file is untouched");
    assert.match(readFileSync(path.join(d, "council-a.txt"), "utf8"), /Lankford/);
    app.syncSearch(true);
    assert.equal((await pub.get("/api/search?q=langford")).json.total, 1, "search finds the corrected word");
    assert.equal((await pub.get("/api/search?q=lankford")).json.total, 0, "and no longer the wrong one");
    assert.match((await admin.get("/api/admin/audit?limit=10")).text, /corrections\.add/);

    const id = (await admin.get("/api/admin/corrections")).json.rules[0].id;
    assert.equal((await admin.req("DELETE", `/api/admin/corrections/${id}`)).status, 200);
    assert.match((await pub.get("/media/council-a/council-a.transcript.json")).text, /Lankford/);
    app.syncSearch(true);
    assert.equal((await pub.get("/api/search?q=lankford")).json.total, 1, "search follows the words back");
    assert.match((await admin.get("/api/admin/audit?limit=10")).text, /corrections\.remove/);
  });
});
