/**
 * Speaker names added by hand: applied when serving (the files on disk
 * stay as the transcriber wrote them), in every readable format, in search,
 * through the admin API and its page.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { NAMES_FILE, NamesError, applyNames, cleanNames, kindOf, labelsOf, nameSegments, namedFile, readNames, writeNames } from "../src/speakers.js";
import { tmpDir, type HasAfter } from "./helpers.js";
import { fixtures } from "./fixtures.js";
import { Client, startApp } from "./server.js";

const TRANSCRIPT = {
  model: "large-v3-turbo",
  segments: [
    { start: 0.03, end: 2.95, text: "My name is Marie Watmo and I will be the moderator.", label: "Speaker 1", speaker: "SPEAKER_00", zoom_speaker: "Zoom Council" },
    { start: 5, end: 9, text: "Speaker 1: is not a label here.", label: "Speaker 2" },
    { start: 10, end: 12, text: "Thank you.", label: "Speaker 1" },
    { start: 20, end: 30, text: "I move that we adjourn.", label: "Eric McNiece" },
    { start: 40, end: 41, text: "Hello.", zoom_speaker: "Zoom Council" },
    { start: 50, end: 51, text: "No label at all." },
  ],
};
const VTT = `WEBVTT\n\nNOTE x\n\n1\n00:00:00.031 --> 00:00:02.954\n<v Speaker 1>My name is Marie.\n\n2\n00:00:05.000 --> 00:00:09.000\n<v Speaker 2>The <v Speaker 1> tag in the talk stays.\n\n3\n00:00:20.000 --> 00:00:30.000\n<v Eric McNiece>I move.\n`;
const SRT = `1\n00:00:00,031 --> 00:00:02,954\nSpeaker 1: My name is Marie.\n\n2\n00:00:05,000 --> 00:00:09,000\nSpeaker 2: Speaker 1: is not a label here.\n\n3\n00:00:20,000 --> 00:00:30,000\nEric McNiece: I move.\n`;
const TXT = `[00:00:00] Speaker 1:\nMy name is Marie.\nSpeaker 1: said in passing.\n\n[00:00:05] Speaker 2:\nSpeaker 1: is not a label here.\n\n[00:00:20] Eric McNiece:\nI move.\n`;

describe("applying names", () => {
  const names = { "Speaker 1": "Marie Watmo", "Speaker 2": "Councillor O'Brien", "Eric McNiece": "Eric (Councillor)" };

  it("each format, anchored to where the transcriber puts labels, so the talk itself is untouched", () => {
    const vtt = applyNames("vtt", VTT, names);
    assert.match(vtt, /^<v Marie Watmo>My name is Marie\.$/m);
    assert.match(vtt, /^<v Councillor O'Brien>The <v Speaker 1> tag in the talk stays\.$/m);   // only a cue's leading tag
    assert.match(vtt, /^<v Eric \(Councillor\)>I move\.$/m);
    const srt = applyNames("srt", SRT, names);
    assert.match(srt, /^Marie Watmo: My name is Marie\.$/m);
    assert.match(srt, /^Councillor O'Brien: Speaker 1: is not a label here\.$/m);              // the first one only
    assert.match(srt, /^Eric \(Councillor\): I move\.$/m);
    assert.doesNotMatch(srt, /^Speaker 1: My/m);
    const txt = applyNames("txt", TXT, names);
    assert.match(txt, /^\[00:00:00\] Marie Watmo:$/m);
    assert.match(txt, /^Speaker 1: said in passing\.$/m);                                       // a line of speech, not a header
    assert.match(txt, /^\[00:00:20\] Eric \(Councillor\):$/m);
    const json = JSON.parse(applyNames("json", JSON.stringify(TRANSCRIPT), names));
    assert.deepEqual(json.segments.map((s: { label?: string }) => s.label ?? null), ["Marie Watmo", "Councillor O'Brien", "Marie Watmo", "Eric (Councillor)", null, null]);
    assert.equal(json.names_applied, true);
    assert.equal(json.segments[1].text, "Speaker 1: is not a label here.");                     // the words are never changed
    assert.equal(json.segments[0].speaker, "SPEAKER_00");                                        // nor the transcriber's own fields
    // A segment with only a Zoom name is renameable by that name.
    assert.equal(JSON.parse(applyNames("json", JSON.stringify(TRANSCRIPT), { "Zoom Council": "Room" })).segments[4].label, "Room");
    // No names: the text exactly as it was; names that match nothing: no flag.
    assert.equal(applyNames("vtt", VTT, {}), VTT);
    assert.equal(JSON.parse(applyNames("json", JSON.stringify(TRANSCRIPT), { "Speaker 9": "X" })).names_applied, undefined);
    // Two voices, one name: merged.
    assert.equal([...applyNames("srt", SRT, { "Speaker 1": "A", "Speaker 2": "A" }).matchAll(/^A: /gm)].length, 2);
    // Regex characters in a label are just characters.
    assert.match(applyNames("vtt", "<v a.b (c)>x", { "a.b (c)": "N" }), /^<v N>x$/);
    assert.equal(applyNames("vtt", "<v axb (c)>x", { "a.b (c)": "N" }), "<v axb (c)>x");
  });

  it("names are validated against the transcript's own labels and tidied", () => {
    const valid = new Set(["Speaker 1", "Speaker 2"]);
    assert.deepEqual(cleanNames({ "Speaker 1": "  Marie   Watmo ", "Speaker 2": "" }, valid), { "Speaker 1": "Marie Watmo" });
    assert.deepEqual(cleanNames({ "Speaker 1": null, "Speaker 2": "  " }, valid), {});
    assert.deepEqual(cleanNames({ "Speaker 1": "Marie\nWatmo\t(Chair)" }, valid), { "Speaker 1": "Marie Watmo (Chair)" });       // whitespace is tidied, not refused
    assert.deepEqual(cleanNames({}, valid), {});
    for (const [bad, re] of [[{ "Speaker 9": "X" }, /isn't a speaker/], [{ "Speaker 1": 5 }, /must be text/], [{ "Speaker 1": "x".repeat(61) }, /over 60/], [{ "Speaker 1": "a<b" }, /can't contain/],
      [{ "Speaker 1": "a>b" }, /can't contain/], [{ "Speaker 1": "a&b" }, /can't contain/], [{ "Speaker 1": "a\u0001b" }, /can't contain/], [[], /must be an object/], ["x", /must be an object/], [null, /must be an object/]] as [unknown, RegExp][]) {
      assert.throws(() => cleanNames(bad, valid), (e: Error) => e instanceof NamesError && re.test(e.message), JSON.stringify(bad));
    }
  });

  it("labels in order of first appearance, with time spoken and a first line", () => {
    const l = labelsOf(TRANSCRIPT);
    assert.deepEqual(l.map((x) => [x.label, x.segments, x.seconds]), [["Speaker 1", 2, 5], ["Speaker 2", 1, 4], ["Eric McNiece", 1, 10], ["Zoom Council", 1, 1]]);
    assert.deepEqual(l[0].first, { t: 0.03, text: "My name is Marie Watmo and I will be the moderator." });
    assert.deepEqual(labelsOf({}), []);
    assert.deepEqual(labelsOf(null), []);
    assert.deepEqual(nameSegments([{ start: 1, label: "Speaker 1" }, { start: 2 }], { "Speaker 1": "A" }), [{ start: 1, label: "A" }, { start: 2 }]);
  });

  it("the names file: read tolerantly, written atomically, and only the readable files are renamed", (t) => {
    const dir = tmpDir({ after: (fn) => t.after(fn) } as HasAfter);
    assert.deepEqual(readNames(dir), {});
    writeFileSync(path.join(dir, NAMES_FILE), "{garbage");
    assert.deepEqual(readNames(dir), {});
    writeFileSync(path.join(dir, NAMES_FILE), JSON.stringify({ "Speaker 1": "A", "": "x", "Speaker 2": 5, "Speaker 3": "  " }));
    assert.deepEqual(readNames(dir), { "Speaker 1": "A" });
    writeNames(dir, { "Speaker 1": "Marie" });
    assert.equal(existsSync(path.join(dir, `${NAMES_FILE}.tmp`)), false);
    assert.deepEqual(JSON.parse(readFileSync(path.join(dir, NAMES_FILE), "utf8")), { "Speaker 1": "Marie" });
    for (const [f, k] of [["s.transcript.json", "json"], ["s.vtt", "vtt"], ["s.srt", "srt"], ["s.txt", "txt"], ["s.mp4", null], ["manifest.json", null], ["other.vtt", null], ["s.zoom-captions.vtt", null]] as const) assert.equal(kindOf("s", f), k, f);
    writeFileSync(path.join(dir, "s.vtt"), VTT);
    const cache = new Map<string, string>();
    assert.match(namedFile(dir, "s", "s.vtt", cache)!, /<v Marie>My name is Marie/);
    assert.equal(namedFile(dir, "s", "s.mp4", cache), null);
    writeNames(dir, {});
    assert.equal(namedFile(dir, "s", "s.vtt", cache), null);                                                       // no names: serve the file itself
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
  writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify(TRANSCRIPT));
  writeFileSync(path.join(d, "council-a.vtt"), VTT); writeFileSync(path.join(d, "council-a.srt"), SRT); writeFileSync(path.join(d, "council-a.txt"), TXT);
  await app.accounts.create({ email: "admin@example.com", role: "admin", password: "admin password 1", verified: true });
  await app.accounts.create({ email: "reader@example.com", role: "user", password: "reader password 1", verified: true });
  const as = async (e: string, p: string) => { const c = new Client(base); assert.equal((await c.login(e, p)).status, 200); return c; };
  return { app, base, out, d, admin: await as("admin@example.com", "admin password 1"), reader: await as("reader@example.com", "reader password 1"), pub: new Client(base) };
}

describe("speaker names through the server", () => {
  it("the admin names voices; every transcript view shows them, the files on disk don't change", async (t) => {
    const { app, d, admin, pub } = await setup(t);
    const ed = await admin.get("/api/admin/recordings/council-a/speakers");
    assert.equal(ed.status, 200);
    assert.deepEqual(ed.json.labels.map((l: { label: string; name: string | null }) => [l.label, l.name]), [["Speaker 1", null], ["Speaker 2", null], ["Eric McNiece", null], ["Zoom Council", null]]);
    assert.equal((await pub.get("/media/council-a/council-a.vtt")).text, VTT);                                      // before: as the transcriber wrote it
    const put = await admin.req("PUT", "/api/admin/recordings/council-a/speakers", { names: { "Speaker 1": "Marie Watmo", "Speaker 2": "Councillor O'Brien" } });
    assert.deepEqual([put.status, put.json.names], [200, { "Speaker 1": "Marie Watmo", "Speaker 2": "Councillor O'Brien" }]);
    const vtt = await pub.get("/media/council-a/council-a.vtt");
    assert.deepEqual([vtt.status, vtt.headers.get("content-type"), vtt.headers.get("content-length")], [200, "text/vtt; charset=utf-8", String(Buffer.byteLength(vtt.text))]);
    assert.match(vtt.text, /<v Marie Watmo>My name is Marie/);
    assert.match((await pub.get("/media/council-a/council-a.srt")).text, /^Marie Watmo: My name/m);
    assert.match((await pub.get("/media/council-a/council-a.txt")).text, /^\[00:00:00\] Marie Watmo:$/m);
    const json = (await pub.get("/media/council-a/council-a.transcript.json")).json;
    assert.deepEqual([json.names_applied, json.segments[0].label, json.segments[3].label], [true, "Marie Watmo", "Eric McNiece"]);
    assert.equal((await pub.req("HEAD", "/media/council-a/council-a.vtt")).status, 200);
    // Files that aren't transcripts are served as they were; the originals on disk are untouched.
    assert.equal((await pub.get("/media/council-a/council-a.zoom-captions.vtt")).status, 200);
    assert.equal(readFileSync(path.join(d, "council-a.vtt"), "utf8"), VTT);
    assert.equal(JSON.parse(readFileSync(path.join(d, "council-a.transcript.json"), "utf8")).segments[0].label, "Speaker 1");
    // The admin's own player gets them too; the API's downloads and the editor's labels are as intended.
    assert.match((await admin.get("/admin/media/council-a/council-a.vtt")).text, /<v Marie Watmo>/);
    assert.equal((await admin.get("/api/admin/recordings/council-a/speakers")).json.labels[0].name, "Marie Watmo");
    assert.equal((await admin.get("/api/admin/recordings/council-a/speakers")).json.labels[0].label, "Speaker 1");     // still by the original label
    assert.match(readFileSync(path.join(d, "speaker-names.json"), "utf8"), /Marie Watmo/);
    assert.match((await admin.get("/api/admin/audit?limit=10")).text, /speakers\.update/);
    // Changing it takes effect at once; clearing returns the original.
    await admin.req("PUT", "/api/admin/recordings/council-a/speakers", { names: { "Speaker 1": "Marie W." } });
    assert.match((await pub.get("/media/council-a/council-a.srt")).text, /^Marie W\.: My name/m);
    await admin.req("PUT", "/api/admin/recordings/council-a/speakers", { names: {} });
    assert.equal((await pub.get("/media/council-a/council-a.vtt")).text, VTT);
    void app;
  });

  it("API downloads carry the names too, and the search finds a person by name", async (t) => {
    const { app, admin, pub } = await setup(t);
    app.syncSearch(true);
    assert.equal((await pub.get("/api/search?q=marie+watmo")).json.total, 1);                                         // the text itself says it
    assert.equal((await pub.get("/api/search?q=councillor+o%27brien")).json.total, 0);
    await admin.req("PUT", "/api/admin/recordings/council-a/speakers", { names: { "Speaker 2": "Councillor O'Brien" } });   // re-indexes by itself
    const r = (await pub.get("/api/search?q=o%27brien")).json;
    assert.deepEqual([r.total, r.hits[0].speaker], [1, "Councillor O'Brien"]);                                       // found by who said it
    await admin.req("PUT", "/api/admin/recordings/council-a/speakers", { names: {} });
    assert.equal((await pub.get("/api/search?q=o%27brien")).json.total, 0);
    // A token download of the transcript is renamed as well.
    await admin.req("PUT", "/api/admin/recordings/council-a/speakers", { names: { "Speaker 1": "Marie Watmo" } });
    const tok = (await admin.post("/api/account/tokens", { label: "t" })).json.token;
    const dl = await new Client(pub.base).req("GET", "/api/v1/meetings/council-a/files/council-a.txt", undefined, { authorization: `Bearer ${tok}` });
    assert.match(dl.text, /^\[00:00:00\] Marie Watmo:$/m);
    assert.equal(dl.headers.get("content-disposition"), 'attachment; filename="council-a.txt"');
  });

  it("gating and validation: admin only, real labels only, tidy values", async (t) => {
    const { reader, pub, admin, d } = await setup(t);
    const url = "/api/admin/recordings/council-a/speakers";
    assert.equal((await pub.get(url)).status, 401);
    assert.equal((await reader.get(url)).status, 403);
    assert.equal((await reader.req("PUT", url, { names: { "Speaker 1": "X" } })).status, 403);
    assert.equal((await admin.req("PUT", url, { names: { "Speaker 1": "X" } }, { origin: "https://evil.example" })).status, 403);
    for (const [body, re] of [[{ names: { "Speaker 9": "X" } }, /isn't a speaker/], [{ names: { "Speaker 1": "<b>" } }, /can't contain/], [{ names: [] }, /must be an object/], [{}, /must be an object/]] as [object, RegExp][]) {
      const r = await admin.req("PUT", url, body);
      assert.deepEqual([r.status, re.test(r.json.error)], [400, true], JSON.stringify(body));
    }
    assert.equal(existsSync(path.join(d, "speaker-names.json")), false);                                              // nothing was written
    assert.equal((await admin.get("/api/admin/recordings/orphan-nothing/speakers")).status, 404);
    assert.equal((await admin.get("/api/admin/recordings/failed-d/speakers")).status, 404);                           // no transcript
    assert.equal((await admin.get("/api/admin/recordings/..%2Fx/speakers")).status, 404);
  });

  it("the player says some names were added by hand", () => {
    assert.match(readFileSync("src/pages/common.ts", "utf8"), /t\.names_applied \? " Some speaker names were added by hand\."/);
  });
});

describe("names for single lines", () => {
  const url = "/api/admin/recordings/council-a/speakers";

  it("a line's own name never changes another line, and a later correction can't overwrite an earlier one", async (t) => {
    const { d, admin, reader, pub } = await setup(t);
    assert.equal((await reader.post(`${url}/line`, { start: 0.03, name: "X" })).status, 403);
    assert.equal((await pub.post(`${url}/line`, { start: 0.03, name: "X" })).status, 401);
    // The voice is called Marie; the first line is really somebody else, and so is the third.
    await admin.req("PUT", url, { names: { "Speaker 1": "Marie Watmo" } });
    assert.equal((await admin.post(`${url}/line`, { start: 0.03, name: "Tanya Sunshine (caller)" })).status, 200);
    assert.equal((await admin.post(`${url}/line`, { start: 10, name: "Clr. Dunnett" })).status, 200);
    const json = (await pub.get("/media/council-a/council-a.transcript.json")).json;
    assert.deepEqual(json.segments.slice(0, 3).map((s: { label: string }) => s.label), ["Tanya Sunshine (caller)", "Speaker 2", "Clr. Dunnett"]);
    // Naming the first line again changes only that line.
    await admin.post(`${url}/line`, { start: 0.03, name: "Tanya S." });
    assert.deepEqual((await pub.get("/media/council-a/council-a.transcript.json")).json.segments.map((s: { label: string }) => s.label).slice(0, 3), ["Tanya S.", "Speaker 2", "Clr. Dunnett"]);
    // The subtitle files and the text file follow (the text file where the line starts a turn); the files on disk don't change.
    assert.match((await pub.get("/media/council-a/council-a.vtt")).text, /^<v Tanya S\.>My name is Marie\.$/m);
    assert.match((await pub.get("/media/council-a/council-a.srt")).text, /^Tanya S\.: My name is Marie\.$/m);
    assert.match((await pub.get("/media/council-a/council-a.txt")).text, /^\[00:00:00\] Tanya S\.:$/m);
    assert.match(readFileSync(path.join(d, "council-a.vtt"), "utf8"), /<v Speaker 1>My name/);
    // The editor sees them per line, and the voice's own name is untouched.
    const ed = (await admin.get(`${url}?lines=1`)).json;
    assert.deepEqual(ed.lineNames.slice(0, 3), ["Tanya S.", null, "Clr. Dunnett"]);
    assert.deepEqual([ed.labels[0].name, ed.labels[0].overridden], ["Marie Watmo", 2]);
    // Search finds the line by its own name.
    assert.equal((await pub.get("/api/search?q=Tanya")).json.hits.length > 0, true);
    // A line the transcriber gave no speaker at all (start 50) can be given one too; it shows everywhere the page and API do.
    assert.equal((await admin.post(`${url}/line`, { start: 50, name: "Clerk" })).status, 200);
    assert.equal((await pub.get("/media/council-a/council-a.transcript.json")).json.segments[5].label, "Clerk");
    assert.equal((await admin.post("/api/admin/recordings/council-a/lines/speaker", { starts: [40, 50], name: "Clerk" })).status, 200);   // and in a bulk selection
    assert.deepEqual((await admin.get(`${url}?lines=1`)).json.lineNames.slice(4), ["Clerk", "Clerk"]);
    assert.equal((await admin.post(`${url}/line`, { start: 50, name: "" })).status, 200);
    assert.equal((await admin.post(`${url}/line`, { start: 40, name: "" })).status, 200);
    // Empty name = the line follows its voice again; unknown start = refused; bad names refused.
    assert.equal((await admin.post(`${url}/line`, { start: 0.03, name: "" })).status, 200);
    assert.equal((await pub.get("/media/council-a/council-a.transcript.json")).json.segments[0].label, "Marie Watmo");
    assert.equal((await admin.post(`${url}/line`, { start: 777, name: "X" })).status, 409);
    assert.equal((await admin.post(`${url}/line`, { start: 10, name: "<b>" })).status, 400);
    assert.match((await admin.get("/api/admin/audit?limit=10")).text, /speakers\.line/);
  });

  it("an override whose voice no longer matches (a transcript made again) is ignored", () => {
    const segs = [{ start: 1, end: 3, label: "Speaker 7", text: "x" }];
    assert.equal(nameSegments(segs, {}, [{ start: 1, end: 3, was: "Speaker 1", name: "Nobody" }])[0].label, "Speaker 7");
    assert.equal(nameSegments(segs, {}, [{ start: 1, end: 3, was: "Speaker 7", name: "Somebody" }])[0].label, "Somebody");
  });

  it("teaching from corrected lines uses only lines named one by one, and a voice's own teach skips them", async (t) => {
    const { admin, d } = await setup(t);
    writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify({ model: "m", segments: [
      { start: 10, end: 22, text: "a", label: "Speaker 1" }, { start: 23, end: 30, text: "b", label: "Speaker 1" }, { start: 31, end: 33, text: "c", label: "Speaker 1" },
      { start: 60, end: 80, text: "d", label: "Speaker 1" }] }));
    assert.equal((await admin.post(`${url}/teach-lines`, { name: "Nobody" })).status, 400);                   // nothing named that on its own
    await admin.post(`${url}/line`, { start: 10, name: "Pat Lee" });
    await admin.post(`${url}/line`, { start: 23, name: "Pat Lee" });
    const taught = await admin.post(`${url}/teach-lines`, { name: "Pat Lee" });
    assert.equal(taught.status, 201, taught.text);
    const roster = (await admin.get("/api/admin/voices?scope=council")).json.people;
    assert.deepEqual(roster[0].samples.map((s: { start: number; end: number }) => [s.start, s.end]), [[10, 30]]);       // the two lines joined across a 1 s gap
    // "Teach this voice" for Speaker 1 leaves the lines named on their own out: only 60-80 remains.
    const voice = await admin.post(`${url}/teach`, { label: "Speaker 1", name: "Marie" });
    assert.equal(voice.status, 201, voice.text);
    const marie = (await admin.get("/api/admin/voices?scope=council")).json.people.find((p: { name: string }) => p.name === "Marie");
    assert.deepEqual(marie.samples.map((s: { start: number; end: number }) => [s.start, s.end]), [[60, 80]]);
  });

  it("teaching from SELECTED lines uses only those, and only if they are all named as that person", async (t) => {
    const { admin, reader, d } = await setup(t);
    writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify({ model: "m", segments: [
      { start: 10, end: 22, text: "a", label: "Speaker 1" }, { start: 23, end: 30, text: "b", label: "Speaker 1" }, { start: 60, end: 80, text: "d", label: "Speaker 1" },
      { start: 90, end: 92, text: "e", label: "Speaker 2" }] }));
    await admin.post("/api/admin/recordings/council-a/lines/speaker", { starts: [10, 23, 60], name: "Pat Lee" });
    assert.equal((await reader.post(`${url}/teach-lines`, { name: "Pat Lee", starts: [10] })).status, 403);
    assert.equal((await admin.post(`${url}/teach-lines`, { name: "Pat Lee", starts: [10, 90] })).status, 400);        // 90 isn't named Pat Lee
    const gone = await admin.post(`${url}/teach-lines`, { name: "Pat Lee", starts: [10, 777] });
    assert.equal(gone.status, 409, gone.text);                                                                         // unknown line
    assert.equal((await admin.post(`${url}/teach-lines`, { name: "Pat Lee", starts: [] })).status, 400);
    const taught = await admin.post(`${url}/teach-lines`, { name: "Pat Lee", starts: [60] });                         // only the 20 s line
    assert.equal(taught.status, 201, taught.text);
    const roster = (await admin.get("/api/admin/voices?scope=council")).json.people;
    assert.deepEqual(roster[0].samples.map((s: { start: number; end: number }) => [s.start, s.end]), [[60, 80]]);
    // Selected lines that make no stretch of 5 s are refused with a reason.
    await admin.post(`${url}/line`, { start: 90, name: "Pat Lee" });
    const short = await admin.post(`${url}/teach-lines`, { name: "Pat Lee", starts: [90] });
    assert.equal(short.status, 409);
    assert.match(short.json.error, /selected lines/);
  });

  it("naming a line builds up a person who is already taught, follows a rename, and never makes a person from a typo", async (t) => {
    const { admin, d } = await setup(t);
    writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify({ model: "m", segments: [
      { start: 10, end: 22, text: "a", label: "Speaker 1" }, { start: 23, end: 30, text: "b", label: "Speaker 1" }, { start: 60, end: 80, text: "d", label: "Speaker 1" }] }));
    const samples = async (name: string) => ((await admin.get("/api/admin/voices?scope=council")).json.people as { name: string; samples: { start: number; end: number }[] }[])
      .find((p) => p.name === name)?.samples.map((x) => [x.start, x.end]);
    // A new name is not taught by naming a line (a typo would make a person); "Teach from these lines" starts one.
    const first = await admin.post(`${url}/line`, { start: 10, name: "Pat Lee" });
    assert.deepEqual([first.json.training.person, await samples("Pat Lee")], [null, undefined]);
    await admin.post(`${url}/line`, { start: 23, name: "Pat Lee" });
    assert.equal((await admin.post(`${url}/teach-lines`, { name: "Pat Lee" })).status, 201);
    assert.deepEqual(await samples("Pat Lee"), [[10, 30]]);
    // From now on a line named Pat Lee (any case) adds its run, and the sample follows the line's name.
    const more = await admin.post(`${url}/line`, { start: 60, name: "pat lee" });
    assert.deepEqual([more.json.training.person, more.json.training.added], ["Pat Lee", 1]);
    assert.deepEqual(await samples("Pat Lee"), [[10, 30], [60, 80]]);
    const typo = await admin.post(`${url}/line`, { start: 60, name: "Pat Leee" });
    assert.equal(typo.json.training.person, null);
    assert.deepEqual(await samples("Pat Lee"), [[10, 30]]);                                                    // the line left Pat Lee: its sample went
    assert.equal(await samples("Pat Leee"), undefined);                                                         // and no new person was made
    await admin.post(`${url}/line`, { start: 60, name: "Pat Lee" });
    assert.deepEqual(await samples("Pat Lee"), [[10, 30], [60, 80]]);
    const cleared = await admin.post(`${url}/line`, { start: 60, name: "" });
    assert.deepEqual([cleared.json.training.removed, await samples("Pat Lee")], [1, [[10, 30]]]);             // the hand-taught sample stays
  });
});

describe("several lines at once", () => {
  const url = "/api/admin/recordings/council-a";
  // The opening is applause the speech recognition looped over, then a real speaker.
  const SEGS = [
    { start: 2, end: 2.5, text: " Mayor Goodmanson.", label: "Speaker 1" },
    { start: 3, end: 3.5, text: "Mayor Goodmanson.", label: "Speaker 2" },
    { start: 4, end: 4.5, text: "Mayor Goodmanson.", label: "Speaker 2" },
    { start: 10, end: 14, text: "Welcome to the first meeting.", label: "Speaker 3" },
    { start: 20, end: 22, text: "Thank you.", label: "Speaker 3" },
    { start: 30, end: 32, text: "Thank you.", label: "Speaker 4" },
  ];
  const T_VTT = `WEBVTT\n\n1\n00:00:02.000 --> 00:00:02.500\n<v Speaker 1>Mayor Goodmanson.\n\n2\n00:00:03.000 --> 00:00:03.500\n<v Speaker 2>Mayor Goodmanson.\n\n3\n00:00:04.000 --> 00:00:04.500\n<v Speaker 2>Mayor Goodmanson.\n\n4\n00:00:10.000 --> 00:00:14.000\n<v Speaker 3>Welcome to the first meeting.\n`;
  const T_SRT = `1\n00:00:02,000 --> 00:00:02,500\nSpeaker 1: Mayor Goodmanson.\n\n2\n00:00:03,000 --> 00:00:03,500\nSpeaker 2: Mayor Goodmanson.\n\n3\n00:00:04,000 --> 00:00:04,500\nSpeaker 2: Mayor Goodmanson.\n\n4\n00:00:10,000 --> 00:00:14,000\nSpeaker 3: Welcome to the first meeting.\n`;
  const T_TXT = `[00:00:02] Speaker 1:\nMayor Goodmanson.\n\n[00:00:03] Speaker 2:\nMayor Goodmanson.\nMayor Goodmanson.\n\n[00:00:10] Speaker 3:\nWelcome to the first meeting.\n\n[00:00:20] Speaker 3:\nThank you.\n\n[00:00:30] Speaker 4:\nThank you.\n`;

  async function arrange(t: TestContext) {
    const s = await setup(t);
    writeFileSync(path.join(s.d, "council-a.transcript.json"), JSON.stringify({ model: "m", segments: SEGS }));
    writeFileSync(path.join(s.d, "council-a.vtt"), T_VTT); writeFileSync(path.join(s.d, "council-a.srt"), T_SRT); writeFileSync(path.join(s.d, "council-a.txt"), T_TXT);
    return s;
  }
  const labels = async (c: Client) => ((await c.get("/media/council-a/council-a.transcript.json")).json.segments as { label?: string; text: string }[]);

  it("one speaker name for many lines, one write; empty puts them back; nothing is changed for anyone else", async (t) => {
    const { d, admin, reader, pub } = await arrange(t);
    assert.equal((await reader.post(`${url}/lines/speaker`, { starts: [2], name: "X" })).status, 403);
    assert.equal((await pub.post(`${url}/lines/speaker`, { starts: [2], name: "X" })).status, 401);
    const r = await admin.post(`${url}/lines/speaker`, { starts: [3, 2, 4, 3.01], name: "Crowd" });   // order and a repeat don't matter
    assert.deepEqual([r.status, r.json.count, r.json.name], [200, 3, "Crowd"]);
    assert.deepEqual((await labels(pub)).map((s) => s.label), ["Crowd", "Crowd", "Crowd", "Speaker 3", "Speaker 3", "Speaker 4"]);
    assert.match((await pub.get("/media/council-a/council-a.vtt")).text, /^<v Crowd>Mayor Goodmanson\.$/m);
    assert.equal(JSON.parse(readFileSync(path.join(d, "speaker-lines.json"), "utf8")).lines.length, 3);
    const ed = (await admin.get(`${url}/speakers?lines=1`)).json;
    assert.deepEqual(ed.lineNames.slice(0, 4), ["Crowd", "Crowd", "Crowd", null]);
    const back = await admin.post(`${url}/lines/speaker`, { starts: [2, 3], name: "" });
    assert.deepEqual([back.status, back.json.count, back.json.name], [200, 2, null]);
    assert.deepEqual((await labels(pub)).slice(0, 3).map((s) => s.label), ["Speaker 1", "Speaker 2", "Crowd"]);
    // Refused: nothing selected, too many, an unknown line (the transcript changed), a bad name.
    assert.equal((await admin.post(`${url}/lines/speaker`, { starts: [], name: "X" })).status, 400);
    assert.equal((await admin.post(`${url}/lines/speaker`, { starts: Array.from({ length: 1001 }, (_, i) => i), name: "X" })).status, 400);
    assert.equal((await admin.post(`${url}/lines/speaker`, { starts: [2, 777], name: "X" })).status, 409);
    assert.equal((await admin.post(`${url}/lines/speaker`, { starts: [2], name: "<b>" })).status, 400);
    assert.deepEqual((await labels(pub)).slice(0, 2).map((s) => s.label), ["Speaker 1", "Speaker 2"]);                     // a refused request changes nothing
    assert.match((await admin.get("/api/admin/audit?limit=10")).text, /speakers\.lines/);
  });

  it("\"replace with one line\": the first line gets the words and covers the others, which are left out of every view", async (t) => {
    const { d, app, admin, pub } = await arrange(t);
    const r = await admin.post(`${url}/lines/text`, { starts: [2, 3, 4], mode: "one", text: "  [crowd   chatter] " });
    assert.deepEqual([r.status, r.json.count, r.json.dropped], [200, 3, 2]);
    const segs = (await pub.get("/media/council-a/council-a.transcript.json")).json.segments as { start: number; end: number; text: string; edited?: boolean }[];
    assert.equal(segs.length, 4);
    assert.deepEqual([segs[0].start, segs[0].end, segs[0].text, segs[0].edited], [2, 4.5, " [crowd chatter]", true]);   // covers the dropped lines, keeps its leading space
    assert.equal(segs[1].text, "Welcome to the first meeting.");
    const vtt = (await pub.get("/media/council-a/council-a.vtt")).text;
    assert.equal((vtt.match(/Mayor Goodmanson/g) ?? []).length, 0);                                                        // the first cue's words were replaced, the others' cues left out
    assert.match(vtt, /<v Speaker 1>\[crowd chatter\]/);
    assert.match(vtt, /Welcome to the first meeting\./);
    const srt = (await pub.get("/media/council-a/council-a.srt")).text;
    assert.match(srt, /Speaker 1: \[crowd chatter\]/);
    assert.doesNotMatch(srt, /Mayor Goodmanson/);
    const txt = (await pub.get("/media/council-a/council-a.txt")).text;
    assert.match(txt, /^\[00:00:02\] Speaker 1:\n\[crowd chatter\]\n/);
    assert.doesNotMatch(txt, /Mayor/);
    assert.doesNotMatch(txt, /\[00:00:03\] Speaker 2:/);                          // a turn with no lines left loses its header
    assert.match(txt, /\[00:00:20\] Speaker 3:\nThank you\.\n\n\[00:00:30\] Speaker 4:\nThank you\./);   // the same words elsewhere are untouched
    // The files on disk are as the transcriber wrote them; search finds the new words and not the old.
    assert.equal(readFileSync(path.join(d, "council-a.txt"), "utf8"), T_TXT);
    await app.syncSearch(true);
    assert.equal((await pub.get("/api/search?q=goodmanson")).json.hits.length, 0);
    assert.equal((await pub.get("/api/search?q=chatter")).json.hits.length > 0, true);
    // The editor's lines line up with the page's rows: the dropped ones aren't in either.
    const ed = (await admin.get(`${url}/speakers?lines=1`)).json;
    assert.deepEqual(ed.lines, ["Speaker 1", "Speaker 3", "Speaker 3", "Speaker 4"]);
    assert.match((await admin.get("/api/admin/audit?limit=10")).text, /transcript\.edit/);
  });

  it("the same words on every line, then restore the original words (and the lines that were left out)", async (t) => {
    const { admin, pub } = await arrange(t);
    assert.equal((await admin.post(`${url}/lines/text`, { starts: [20, 30], mode: "each", text: "Thanks." })).status, 200);
    assert.deepEqual((await labels(pub)).slice(-2).map((s) => s.text), ["Thanks.", "Thanks."]);
    await admin.post(`${url}/lines/text`, { starts: [2, 3, 4], mode: "one", text: "[applause]" });
    assert.equal((await labels(pub)).length, 4);
    const back = await admin.post(`${url}/lines/text`, { starts: [2, 3, 4, 20, 30], mode: "restore" });
    assert.deepEqual([back.status, back.json.restored], [200, 5]);
    const segs = await labels(pub);
    assert.deepEqual(segs.map((s) => s.text), SEGS.map((s) => s.text));
    // Restoring only the line that stands for several brings back the lines it covered (they are hidden, so can't be selected).
    await admin.post(`${url}/lines/text`, { starts: [2, 3, 4], mode: "one", text: "[applause]" });
    assert.equal((await labels(pub)).length, 4);
    const lone = await admin.post(`${url}/lines/text`, { starts: [2], mode: "restore" });
    assert.deepEqual([lone.status, lone.json.restored], [200, 3]);
    assert.deepEqual((await labels(pub)).map((s) => s.text), SEGS.map((s) => s.text));
    // A new correction on a restored line starts fresh; an edit whose words changed (a transcript made again) is ignored.
    await admin.post(`${url}/lines/text`, { starts: [10], mode: "each", text: "Hello." });
    assert.equal((await labels(pub))[3].text, "Hello.");
  });

  it("refusals: empty or bad words, an unknown mode, nobody but an admin", async (t) => {
    const { admin, reader, pub } = await arrange(t);
    assert.equal((await reader.post(`${url}/lines/text`, { starts: [2], mode: "each", text: "x" })).status, 403);
    assert.equal((await pub.post(`${url}/lines/text`, { starts: [2], mode: "each", text: "x" })).status, 401);
    assert.equal((await admin.post(`${url}/lines/text`, { starts: [2], mode: "each", text: "   " })).status, 400);
    assert.equal((await admin.post(`${url}/lines/text`, { starts: [2], mode: "each", text: "a\u0001b" })).status, 400);
    assert.equal((await admin.post(`${url}/lines/text`, { starts: [2], mode: "each", text: "x".repeat(1001) })).status, 400);
    assert.equal((await admin.post(`${url}/lines/text`, { starts: [2], mode: "nope", text: "x" })).status, 400);
    assert.equal((await admin.post(`${url}/lines/text`, { starts: [2, 777], mode: "each", text: "x" })).status, 409);
    assert.equal((await labels(pub))[0].text, " Mayor Goodmanson.");                                                     // nothing changed
  });
});
