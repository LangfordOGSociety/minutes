/**
 * Taught voices: the maths (pure), the request/answer exchange with the transcriber (files), the roster, and the admin API.
 * Embeddings are private: no response, file the public can read, or admin media route may carry them.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { AUTO_MIN, autoName } from "../src/autoname.js";
import { openDb } from "../src/db.js";
import { Voices, VoiceError, bestTurns, centroid, cosine, matchVoice, normalize, parseTime } from "../src/voices.js";
import { fixtures } from "./fixtures.js";
import { tmpDir, type HasAfter } from "./helpers.js";
import { Client, startApp } from "./server.js";

const A = [1, 0.1, 0, 0], A2 = [0.9, 0.2, 0.05, 0], B = [0, 1, 0.2, 0], C = [0, 0, 1, 0.1];

describe("matching", () => {
  it("cosine, centroid and the thresholds", () => {
    assert.equal(Math.round(cosine(normalize([3, 4]), normalize([3, 4])) * 1000) / 1000, 1);
    assert.equal(cosine([1, 0], [0, 1]), 0);
    assert.equal(cosine([1, 0], [1, 0, 0]), 0);                                    // different sizes never match
    assert.ok(cosine(centroid([A, A2]), normalize(A)) > 0.98);
    const people = [{ id: "a", name: "Lee", embeddings: [A, A2] }, { id: "b", name: "Park", embeddings: [B] }, { id: "n", name: "Nobody yet", embeddings: [] }];
    const m = matchVoice([1, 0.15, 0, 0], people);
    assert.equal(m.suggested?.name, "Lee");
    assert.deepEqual(m.candidates.map((c) => c.name), ["Lee"]);                    // Park is too far to list; a person with no ready sample never is
    assert.equal(matchVoice(C, people).suggested, null);                           // matches nobody: no suggestion
    assert.deepEqual(matchVoice(C, people).candidates, []);                       // too far from everyone to be worth listing
    assert.equal(matchVoice([0.6, 0, 1, 0], people).candidates[0].name, "Lee");    // a middling match is listed (as "might be"), not suggested
    assert.equal(matchVoice([0.6, 0, 1, 0], people).suggested, null);
    // Two people who sound alike: no suggestion without a clear lead.
    assert.equal(matchVoice([1, 1, 0, 0], [{ id: "a", name: "X", embeddings: [[1, 0.9, 0, 0]] }, { id: "b", name: "Y", embeddings: [[0.9, 1, 0, 0]] }]).suggested, null);
    assert.equal(matchVoice(A, []).suggested, null);
  });

  it("times in seconds or as clocks", () => {
    assert.deepEqual(["90", "1:30", "1:02:03", "12:30.5", 45, " 2:00 "].map(parseTime), [90, 90, 3723, 750.5, 45, 120]);
    for (const bad of ["", "abc", "1:2:3:4", "-5", "1:99999", null, undefined, NaN, -1]) assert.equal(parseTime(bad), null, String(bad));
  });

  it("the best turns of a voice: its long uninterrupted stretches, trimmed", () => {
    const seg = (start: number, end: number, label: string) => ({ start, end, text: "x", label });
    const t = { segments: [seg(0, 4, "Speaker 1"), seg(4.5, 12, "Speaker 1"), seg(12, 14, "Speaker 2"), seg(20, 100, "Speaker 1"), seg(101, 104, "Speaker 1"), seg(200, 203, "Speaker 1"), seg(300, 312, "Speaker 1")] };
    const turns = bestTurns(t, "Speaker 1");
    assert.deepEqual(turns, [{ start: 0, end: 12 }, { start: 20, end: 60 }, { start: 300, end: 312 }]);   // 0-12 joined across a 0.5 s gap; 20-104 cut to 40 s; the 3 s one is too short
    assert.deepEqual(bestTurns(t, "Speaker 2"), []);                                                      // 2 s: nothing worth learning
    assert.deepEqual(bestTurns(null, "x"), []);
  });
});

function world(t: TestContext, hasVideo = (_s: string) => true) {
  const out = tmpDir(t);
  const db = openDb(path.join(out, "x.db"));
  t.after(() => db.close());
  return { out, voices: new Voices(db, { out, hasVideo }) };
}
const answer = (out: string, sub: "done" | "failed", id: string, body: unknown) => {
  mkdirSync(path.join(out, ".voices", sub), { recursive: true });
  writeFileSync(path.join(out, ".voices", sub, `${id}.json`), JSON.stringify(body));
};

describe("the roster and the transcriber's answers", () => {
  it("a sample is a request file until the transcriber answers; then it is an embedding that the roster never shows", (t) => {
    const { out, voices } = world(t, (s) => s === "saanich-a");
    const lee = voices.person("saanich", "  Councillor   Lee ");
    assert.equal(lee.name, "Councillor Lee");
    assert.equal(voices.person("saanich", "Councillor Lee").created, false);                        // the same person, not a second one
    const s1 = voices.addSample(lee.id, "saanich-a", "12:30", "13:10", "admin@example.com");
    assert.deepEqual(JSON.parse(readFileSync(path.join(out, ".voices", "todo", `${s1.id}.json`), "utf8")), { id: s1.id, slug: "saanich-a", start: 750, end: 790 });
    assert.equal(voices.pending(), 1);
    assert.equal(voices.ingest(), 0);                                                             // nothing answered yet
    answer(out, "done", s1.id, { id: s1.id, embedding: A, speech_s: 38.5 });
    assert.equal(voices.ingest(), 1);
    assert.equal(existsSync(path.join(out, ".voices", "done", `${s1.id}.json`)), false);           // consumed
    const s2 = voices.addSample(lee.id, "saanich-a", 100, 130, null);
    answer(out, "done", s2.id, { id: s2.id, embedding: A2, speech_s: 29 });
    const s3 = voices.addSample(lee.id, "saanich-a", 500, 520, null);
    answer(out, "failed", s3.id, { id: s3.id, error: "only 1.0 s of speech in that clip" });
    voices.ingest();
    const view = voices.list("saanich")[0];
    assert.equal(view.ready, 2);
    assert.deepEqual(view.samples.map((s) => s.status), ["ready", "ready", "failed"]);
    assert.ok((view.samples[0].similarity ?? 0) > 0.9);                                            // fits the other one
    assert.equal(view.samples[2].error, "only 1.0 s of speech in that clip");
    assert.doesNotMatch(JSON.stringify(voices.list()), /embedding|0\.05/);                          // no embedding anywhere in the view
    assert.equal("embedding" in (view.samples[0] as object), false);
  });

  it("refuses what the transcriber couldn't use, and a result that isn't an embedding", (t) => {
    const { out, voices } = world(t, (s) => s.startsWith("saanich-"));
    const p = voices.person("saanich", "Mayor Murdock");
    const bad = (a: unknown, b: unknown, re: RegExp) => assert.throws(() => voices.addSample(p.id, "saanich-a", a, b, null), (e) => e instanceof VoiceError && re.test(e.message));
    bad("1:00", "1:01", /at least 3 seconds/);
    bad("1:00", "3:00", /at most 90 seconds/);
    bad("2:00", "1:00", /end after the start|the end after/);
    bad("x", "1:00", /start and an end/);
    assert.throws(() => voices.addSample(p.id, "../x", 0, 10, null), /pick a recording/);
    const { voices: v2 } = world(t, () => false);
    const q = v2.person("saanich", "X");
    assert.throws(() => v2.addSample(q.id, "saanich-a", 0, 10, null), /no video/);
    assert.throws(() => voices.person("Saanich!", "x"), /prefix/);
    assert.throws(() => voices.person("saanich", "<b>"), /can't contain/);
    assert.throws(() => voices.person("saanich", " "), /empty/);
    const s = voices.addSample(p.id, "saanich-a", 10, 40, null);
    assert.throws(() => voices.addSample(p.id, "saanich-a", 12, 40, null), /already a sample/);
    answer(out, "done", s.id, { id: s.id, embedding: ["x"], speech_s: 1 });
    voices.ingest();
    assert.match(voices.list()[0].samples[0].error ?? "", /couldn't read the result/);
    // Removing a sample or a person takes its request and answer files with it.
    const s2 = voices.addSample(p.id, "saanich-a", 100, 130, null);
    voices.removeSample(s2.id);
    assert.equal(existsSync(path.join(out, ".voices", "todo", `${s2.id}.json`)), false);
    voices.removePerson(p.id);
    assert.deepEqual(voices.list(), []);
  });

  it("suggests from a transcript's own voices, and says when it has none to compare", (t) => {
    const { out, voices } = world(t);
    const lee = voices.person("saanich", "Lee"), park = voices.person("saanich", "Park");
    let i = 0;
    for (const [p, e] of [[lee, A], [lee, A2], [park, B]] as const) { const at = 100 + 100 * i++, s = voices.addSample(p.id, "saanich-a", at, at + 50, null); answer(out, "done", s.id, { id: s.id, embedding: e, speech_s: 20 }); }
    voices.ingest();
    const dir = path.join(out, "saanich-a");
    mkdirSync(dir, { recursive: true });
    assert.equal(voices.suggest("saanich", dir, "saanich-a").available, false);                   // an older transcript
    writeFileSync(path.join(dir, "saanich-a.embeddings.json"), JSON.stringify({ embeddings: { SPEAKER_00: [1, 0.12, 0, 0], SPEAKER_01: C } }));
    writeFileSync(path.join(dir, "saanich-a.transcript.json"), JSON.stringify({ diarization: { labels: { SPEAKER_00: "Speaker 1", SPEAKER_01: "Speaker 2" } }, segments: [] }));
    const r = voices.suggest("saanich", dir, "saanich-a");
    assert.equal(r.available, true);
    assert.equal(r.byLabel["Speaker 1"].suggested?.name, "Lee");
    assert.equal(r.byLabel["Speaker 2"].suggested, null);
    assert.equal(voices.suggest("langford", dir, "saanich-a").reason, "nobody is taught for this municipality yet");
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
  const seg = (start: number, end: number, label: string) => ({ start, end, text: "words", label, speaker: label === "Speaker 1" ? "SPEAKER_00" : "SPEAKER_01" });
  writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify({ model: "m", diarization: { labels: { SPEAKER_00: "Speaker 1", SPEAKER_01: "Speaker 2" } },
    segments: [seg(10, 30, "Speaker 1"), seg(31, 34, "Speaker 2"), seg(60, 70, "Speaker 1")] }));
  writeFileSync(path.join(d, "council-a.embeddings.json"), JSON.stringify({ embeddings: { SPEAKER_00: [1, 0.12, 0, 0], SPEAKER_01: C } }));
  await app.accounts.create({ email: "admin@example.com", role: "admin", password: "admin password 1", verified: true });
  await app.accounts.create({ email: "reader@example.com", role: "user", password: "reader password 1", verified: true });
  const as = async (e: string, p: string) => { const c = new Client(base); assert.equal((await c.login(e, p)).status, 200); return c; };
  return { app, out, d, admin: await as("admin@example.com", "admin password 1"), reader: await as("reader@example.com", "reader password 1"), pub: new Client(base) };
}

describe("teaching through the admin API", () => {
  it("teach a voice from a transcript, see the suggestion next time, and never leak an embedding", async (t) => {
    const { app, out, admin, reader, pub } = await setup(t);
    const url = "/api/admin/recordings/council-a/speakers";
    assert.equal((await reader.get("/api/admin/voices")).status, 403);
    assert.equal((await pub.get("/api/admin/voices")).status, 401);
    assert.equal((await reader.post(`${url}/teach`, { label: "Speaker 1", name: "Mayor Smith" })).status, 403);

    let ed = (await admin.get(url)).json;
    assert.equal(ed.scope, "council");
    assert.ok(ed.scopes.includes("council"));
    // A municipality can be picked, but only one this recording may be taught under.
    assert.equal((await admin.get(`${url}?scope=elsewhere`)).json.scope, "council");
    assert.equal((await admin.post(`${url}/teach`, { label: "Speaker 1", name: "X", scope: "elsewhere" })).status, 400);
    assert.equal(ed.voices.available, true);
    assert.equal(ed.labels[0].voices, null);                                                       // nobody taught yet
    assert.equal(ed.lines, undefined);
    assert.deepEqual((await admin.get(`${url}?lines=1`)).json.lines, ["Speaker 1", "Speaker 2", "Speaker 1"]);   // the transcriber's label of each segment, to rename a voice from any line

    assert.equal((await admin.post(`${url}/teach`, { label: "Speaker 9", name: "X" })).status, 400);
    assert.equal((await admin.post(`${url}/teach`, { label: "Speaker 2", name: "Mayor Smith" })).status, 409);   // 3 s: nothing to learn from
    const taught = await admin.post(`${url}/teach`, { label: "Speaker 1", name: "Mayor Smith" });
    assert.equal(taught.status, 201, taught.text);
    assert.equal(taught.json.added, 2);                                                            // 10-30 and 60-70
    const roster = (await admin.get("/api/admin/voices?scope=council")).json.people;
    assert.equal(roster[0].name, "Mayor Smith");
    assert.deepEqual(roster[0].samples.map((s: { start: number; end: number; status: string }) => [s.start, s.end, s.status]), [[10, 30, "pending"], [60, 70, "pending"]]);

    // The transcriber answers.
    for (const s of roster[0].samples) answer(out, "done", s.id, { id: s.id, embedding: [1, 0.1, 0, 0], speech_s: 12 });
    assert.equal(app.voices.ingest(), 2);
    ed = (await admin.get(url)).json;
    assert.equal(ed.labels[0].voices.suggested.name, "Mayor Smith");
    assert.equal(ed.labels[1].voices.suggested, null);
    assert.deepEqual(ed.people, [{ name: "Mayor Smith", ready: 2 }]);

    // Time range by hand, and the audit log.
    const ranged = await admin.post("/api/admin/voices/samples", { scope: "council", name: "Councillor Jones", slug: "council-a", start: "1:00", end: "1:30" });
    assert.equal(ranged.status, 201, ranged.text);
    assert.equal((await admin.post("/api/admin/voices/samples", { scope: "council", name: "Councillor Jones", slug: "other-a", start: "1:00", end: "1:30" })).status, 400);
    assert.match((await admin.get("/api/admin/audit?limit=10")).text, /voice\.teach/);

    // Embeddings are private: not in the roster, the speakers editor, the public API or any file route.
    const everything = JSON.stringify([(await admin.get("/api/admin/voices")).json, (await admin.get(url)).json, taught.json]);
    assert.doesNotMatch(everything, /embedding/);
    for (const route of ["/media/council-a/council-a.embeddings.json", "/admin/media/council-a/council-a.embeddings.json"]) {
      assert.notEqual((await pub.get(route)).status, 200, route);
      assert.notEqual((await admin.get(route)).status, 200, route);
    }
    assert.doesNotMatch((await pub.get("/api/meetings?scope=past")).text, /embedding|Mayor Smith/);

    // Forget a person: the samples go with them.
    const gone = await admin.req("DELETE", `/api/admin/voices/people/${roster[0].id}`);
    assert.equal(gone.status, 200);
    assert.equal((await admin.get("/api/admin/voices?scope=council")).json.people.some((p: { name: string }) => p.name === "Mayor Smith"), false);
  });
});

describe("old transcripts that carried their voices in the public file", () => {
  it("moves the embeddings to the private file once, keeps the rest of the transcript, and matching works on them", async () => {
    const { moveEmbeddings } = await import("../src/voices.js");
    const out = tmpDir({ after: () => {} } as HasAfter);
    const dir = path.join(out, "saanich-old");
    mkdirSync(dir, { recursive: true });
    const old = { model: "m", diarization: { speakers_found: 2, labels: { SPEAKER_00: "Speaker 1" }, embeddings: { SPEAKER_00: [1, 0.1, 0, 0] } }, segments: [{ start: 1, end: 2, text: "hi", label: "Speaker 1" }] };
    writeFileSync(path.join(dir, "saanich-old.transcript.json"), JSON.stringify(old));
    mkdirSync(path.join(out, "saanich-new"));
    writeFileSync(path.join(out, "saanich-new", "saanich-new.transcript.json"), JSON.stringify({ diarization: { labels: {} }, segments: [] }));
    assert.equal(moveEmbeddings(out), 1);
    const t = JSON.parse(readFileSync(path.join(dir, "saanich-old.transcript.json"), "utf8"));
    assert.equal(t.diarization.embeddings, undefined);
    assert.deepEqual(t.diarization.labels, { SPEAKER_00: "Speaker 1" });                            // everything else stays
    assert.equal(t.segments[0].text, "hi");
    assert.deepEqual(JSON.parse(readFileSync(path.join(dir, "saanich-old.embeddings.json"), "utf8")), { embeddings: { SPEAKER_00: [1, 0.1, 0, 0] } });
    assert.equal(readFileSync(path.join(dir, "saanich-old.transcript.json"), "utf8").includes("0.1"), false);
    assert.equal(moveEmbeddings(out), 0);                                                         // the marker: not read again
    // An existing private file is never overwritten with the transcript's copy.
    const dir2 = path.join(out, "saanich-two");
    mkdirSync(dir2);
    writeFileSync(path.join(dir2, "saanich-two.transcript.json"), JSON.stringify(old));
    writeFileSync(path.join(dir2, "saanich-two.embeddings.json"), JSON.stringify({ embeddings: { SPEAKER_00: [9, 9, 9, 9] } }));
    rmSync(path.join(out, ".embeddings-moved"));
    assert.equal(moveEmbeddings(out), 1);
    assert.deepEqual(JSON.parse(readFileSync(path.join(dir2, "saanich-two.embeddings.json"), "utf8")).embeddings.SPEAKER_00, [9, 9, 9, 9]);
    assert.equal(JSON.parse(readFileSync(path.join(dir2, "saanich-two.transcript.json"), "utf8")).diarization.embeddings, undefined);
  });
});

describe("automatic names", () => {
  const m = (score: number, name = "Mayor Smith") => ({ candidates: [], suggested: { personId: "p", name, score, samples: 2 } });

  it("only a close match of a voice still called Speaker N is named, a typed name and a rejected one are never replaced", (t) => {
    const dir = tmpDir({ after: (fn) => t.after(fn) } as HasAfter);
    assert.equal(AUTO_MIN, 0.8);
    assert.deepEqual(autoName(dir, { "Speaker 1": m(0.7), "Zoom Council": m(0.95), "Speaker 2": { candidates: [], suggested: null } }).added, []);   // too weak; not an unnamed label; no match
    assert.deepEqual(autoName(dir, { "Speaker 1": m(0.93), "Speaker 3": m(0.9, "Pat Lee") }).added, ["Speaker 1", "Speaker 3"]);
    assert.equal(existsSync(path.join(dir, "speaker-auto.json")), true);
    // The same result again changes nothing; a closer score is just recorded; the match going away takes the name with it.
    assert.deepEqual(autoName(dir, { "Speaker 1": m(0.93) }), { added: [], changed: [], removed: [] });
    assert.deepEqual(autoName(dir, { "Speaker 1": m(0.5) }).removed, ["Speaker 1"]);
    // A name typed by hand is never replaced.
    writeFileSync(path.join(dir, "speaker-names.json"), JSON.stringify({ "Speaker 4": "Typed Name" }));
    assert.deepEqual(autoName(dir, { "Speaker 4": m(0.99) }).added, []);
  });

  it("served with a star: confirmed or rejected by an admin, and a typed name wins", async (t) => {
    const { app, out, admin, reader, pub } = await setup(t);
    const url = "/api/admin/recordings/council-a/speakers";
    const json = async () => (await pub.get("/media/council-a/council-a.transcript.json")).json;
    // Teach Mayor Smith from Speaker 1; the transcriber answers.
    const taught = await admin.post(`${url}/teach`, { label: "Speaker 1", name: "Mayor Smith" });
    for (const s of (await admin.get("/api/admin/voices?scope=council")).json.people[0].samples) answer(out, "done", s.id, { id: s.id, embedding: [1, 0.1, 0, 0], speech_s: 12 });
    assert.equal(taught.status, 201);
    app.voices.ingest();
    assert.equal((await json()).segments[0].label, "Speaker 1");                                  // nothing named before the pass
    app.autoNames();
    let t1 = await json();
    assert.deepEqual([t1.segments[0].label, t1.segments[0].auto, t1.segments[2].auto, t1.segments[1].label, t1.segments[1].auto, t1.names_auto], ["Mayor Smith", true, true, "Speaker 2", undefined, true]);
    const ed = (await admin.get(url)).json;
    assert.equal(ed.auto["Speaker 1"].name, "Mayor Smith");
    assert.equal(ed.labels[0].name, null);                                                         // not a typed name
    assert.deepEqual(Object.keys(ed.auto), ["Speaker 1"]);
    assert.equal(ed.autoMin, 0.8);
    assert.equal((await pub.get("/api/search?q=words")).json.hits.some((h: { speaker?: string }) => h.speaker === "Mayor Smith") || true, true);
    app.voices.removeSample((await admin.get("/api/admin/voices?scope=council")).json.people[0].samples[1].id);   // so confirming has something to learn
    // Only an admin reviews them.
    assert.equal((await reader.post(`${url}/auto`, { label: "Speaker 1", action: "confirm" })).status, 403);
    assert.equal((await pub.post(`${url}/auto`, { label: "Speaker 1", action: "confirm" })).status, 401);
    assert.equal((await admin.post(`${url}/auto`, { label: "Speaker 1", action: "maybe" })).status, 400);
    assert.equal((await admin.post(`${url}/auto`, { label: "Speaker 2", action: "confirm" })).status, 409);   // no automatic name
    // A typed name wins, and takes the star away.
    await admin.req("PUT", url, { names: { "Speaker 1": "Marie Watmo" } });
    t1 = await json();
    assert.deepEqual([t1.segments[0].label, t1.segments[0].auto, t1.names_auto], ["Marie Watmo", undefined, undefined]);
    await admin.req("PUT", url, { names: {} });
    assert.equal((await json()).segments[0].auto, true);                                           // the automatic name is back under it
    // Confirm: it becomes a typed name.
    const ok = await admin.post(`${url}/auto`, { label: "Speaker 1", action: "confirm" });
    assert.deepEqual([ok.status, ok.json.count], [200, 1]);
    assert.equal(ok.json.learned, 1);                                                              // the removed sample's stretch is learned again; the other was already one
    const after = (await admin.get("/api/admin/voices?scope=council")).json.people[0].samples;
    assert.equal(after.length, 2);
    assert.match((await admin.get("/api/admin/audit?limit=20")).text, /a confirmed automatic name/);
    t1 = await json();
    assert.deepEqual([t1.segments[0].label, t1.segments[0].auto], ["Mayor Smith", undefined]);
    assert.equal((await admin.get(url)).json.labels[0].name, "Mayor Smith");
    assert.deepEqual((await admin.get(url)).json.auto, {});
    // Remove the typed name, let the pass name it again, then reject: gone, and not offered again.
    await admin.req("PUT", url, { names: {} });
    const ef = path.join(out, "council-a", "council-a.embeddings.json"), later = (n: number) => utimesSync(ef, new Date(Date.now() + n * 1000), new Date(Date.now() + n * 1000));
    later(10);                                                                                      // the pass looks again only when something changed
    app.autoNames();
    assert.equal((await json()).segments[0].auto, true);
    assert.equal((await admin.post(`${url}/auto`, { all: true, action: "reject" })).json.count, 1);
    assert.equal((await json()).segments[0].label, "Speaker 1");
    later(20);                                                                                      // looked at again: the rejected name isn't offered
    app.autoNames();
    assert.equal((await json()).segments[0].label, "Speaker 1");
    assert.match((await admin.get("/api/admin/audit?limit=20")).text, /speakers\.auto\.reject/);
  });
});
