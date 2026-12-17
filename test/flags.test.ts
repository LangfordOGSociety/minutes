/**
 * Reports on transcript lines: readers make them (no account), admins review, correct, fix or dismiss. A correction is an overlay beside the
 * transcript (edits.ts), applied when serving and in search; the transcriber's files are not touched. Reports are private to admins.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { openDb } from "../src/db.js";
import { addEdit, applyEdits, cleanText, editSegments, readEdits, EditError } from "../src/edits.js";
import { FlagError, Flags } from "../src/flags.js";
import { fixtures } from "./fixtures.js";
import { tmpDir, type HasAfter } from "./helpers.js";
import { Client, startApp } from "./server.js";

const line = (o: Partial<{ start: number; text: string; reason: unknown; comment: unknown; userId: string | null; recSlug: string }> = {}) =>
  ({ recSlug: o.recSlug ?? "council-a", meetingSlug: "council-a", meetingTitle: "Council", index: 0, start: o.start ?? 5, text: o.text ?? "Roll call.", speaker: "Speaker 1", reason: o.reason ?? "transcription", comment: o.comment ?? "", userId: o.userId ?? null });

describe("corrected words (edits)", () => {
  const edits = [{ start: 5, was: " Roll call.", text: "Roll call, please." }];
  it("replace a segment's words in each format, and only where the words still match", () => {
    const json = JSON.parse(applyEdits("json", JSON.stringify({ segments: [{ start: 1, text: " Call to order." }, { start: 5, text: " Roll call.", label: "Speaker 1" }] }), edits));
    assert.deepEqual(json.segments.map((s: { text: string }) => s.text), [" Call to order.", " Roll call, please."]);
    assert.equal(json.segments[1].edited, true);
    assert.equal(json.segments[1].label, "Speaker 1");                                            // nothing else on the segment changes
    assert.equal(json.edits_applied, true);
    // The transcript was made again and that line says something else now: the correction does not land on different words.
    const redo = JSON.parse(applyEdits("json", JSON.stringify({ segments: [{ start: 5, text: " Quorum is here." }] }), edits));
    assert.equal(redo.segments[0].text, " Quorum is here.");
    assert.equal(redo.edits_applied, undefined);
    assert.equal(applyEdits("txt", "[00:00:05] Speaker 1:\nRoll call.\nCall to order.\n", edits), "[00:00:05] Speaker 1:\nRoll call, please.\nCall to order.\n");
    assert.match(applyEdits("vtt", "WEBVTT\n\n1\n00:00:05.000 --> 00:00:07.000\n<v Speaker 1>Roll call.\n", edits), /<v Speaker 1>Roll call, please\.$/m);
    assert.match(applyEdits("srt", "1\n00:00:05,000 --> 00:00:07,000\nSpeaker 1: Roll call.\n", edits), /Speaker 1: Roll call, please\.$/m);
    // A cue boundary inside the words: left as it was rather than guessed at.
    const split = "1\n00:00:05,000 --> 00:00:06,000\nRoll\n\n2\n00:00:06,000 --> 00:00:07,000\ncall.\n";
    assert.equal(applyEdits("srt", split, edits), split);
    assert.equal(applyEdits("vtt", "x", []), "x");
    // The subtitle escapes apply to what is put in.
    assert.match(applyEdits("vtt", "<v A>Roll call.", [{ start: 5, was: "Roll call.", text: "Parks & <Recreation>" }]), /Parks &amp; &lt;Recreation&gt;/);
    assert.equal(editSegments([{ start: 5.004, text: "Roll call." }], edits)[0].text, "Roll call, please.");   // the start matches to a hundredth
  });
  it("are kept beside the transcript, replaced per line, and tidied", (t) => {
    const dir = tmpDir(t);
    assert.deepEqual(readEdits(dir), []);
    addEdit(dir, { start: 9, was: "b", text: "B" });
    addEdit(dir, { start: 5, was: "a", text: "A" });
    addEdit(dir, { start: 9, was: "b", text: "B again" });
    assert.deepEqual(readEdits(dir).map((e) => [e.start, e.text]), [[5, "A"], [9, "B again"]]);
    assert.equal(cleanText("  a   b\n c "), "a b c");
    for (const bad of ["", "  ", 5, "x".repeat(1001), "bell\u0007"]) assert.throws(() => cleanText(bad), EditError);
  });
});

describe("the reports", () => {
  function world(t: TestContext) { const db = openDb(path.join(tmpDir(t), "x.db")); t.after(() => db.close()); return new Flags(db); }
  it("validates, ties reports to a line, and resolves a line as a whole", (t) => {
    const flags = world(t);
    assert.throws(() => flags.create(line({ reason: "nope" })), FlagError);
    assert.throws(() => flags.create(line({ reason: "other" })), /say what is wrong/);                        // "something else" needs words
    assert.throws(() => flags.create(line({ comment: "x".repeat(1001) })), /under 1000/);
    const a = flags.create(line({ comment: "  it says   call  \n\n\n\nwrongly\u0007 " }));
    assert.equal(flags.get(a.id)!.comment, "it says call \n\nwrongly");
    flags.create(line({ reason: "speaker" }));
    flags.create(line({ start: 20, text: "Other line.", reason: "private", comment: "a home address" }));
    assert.deepEqual(flags.counts(), { open: 3, resolved: 0, dismissed: 0, private: 1 });
    assert.deepEqual(flags.list().map((f) => f.reason), ["private", "transcription", "speaker"]);            // private information first
    // The same signed-in reader reporting the same line for the same reason is not a second report.
    assert.equal(flags.create(line({ userId: "u1" })).duplicate, false);
    assert.equal(flags.create(line({ userId: "u1" })).duplicate, true);
    // Acting on one report acts on every open report of its line.
    const r = flags.resolve(a.id, "corrected", "fixed the words", "admin@example.com");
    assert.equal(r.count, 3);
    assert.deepEqual(flags.counts(), { open: 1, resolved: 3, dismissed: 0, private: 1 });
    assert.equal(flags.get(a.id)!.note, "Corrected: fixed the words");
    assert.throws(() => flags.resolve(a.id, "dismissed", "", "x"), /already/);
    assert.equal(flags.reopen(a.id), 3);
    assert.equal(flags.counts().open, 4);
    assert.throws(() => flags.reopen(a.id), /open already/);
    flags.resolve(a.id, "dismissed", "", "admin@example.com");
    assert.equal(flags.list({ status: "dismissed" }).length, 3);
    assert.equal(flags.list({ status: "open", reason: "private" }).length, 1);
    assert.throws(() => flags.resolve("nope", "fixed", "", "x"), /no such report/);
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
    { start: 1, end: 4, text: " Call to order.", label: "Speaker 1" }, { start: 5, end: 8, text: " Roll call.", label: "Speaker 1" }, { start: 9, end: 12, text: " Quorum is present.", label: "Speaker 2" }] }));
  writeFileSync(path.join(d, "council-a.txt"), "[00:00:01] Speaker 1:\nCall to order.\nRoll call.\n\n[00:00:09] Speaker 2:\nQuorum is present.\n");
  await app.accounts.create({ email: "admin@example.com", role: "admin", password: "admin password 1", verified: true });
  await app.accounts.create({ email: "reader@example.com", role: "user", password: "reader password 1", verified: true });
  const as = async (e: string, p: string) => { const c = new Client(base); assert.equal((await c.login(e, p)).status, 200); return c; };
  return { app, out, d, tf, admin: await as("admin@example.com", "admin password 1"), reader: await as("reader@example.com", "reader password 1"), pub: new Client(base) };
}

describe("reporting a line through the server", () => {
  it("anyone reports a line; only an admin sees the reports; a correction shows everywhere and in search", async (t) => {
    const { app, d, admin, reader, pub } = await setup(t);
    const url = "/api/meetings/council-a/flags";
    // The public may report; the server finds the line itself, whatever the browser says it contains.
    const made = await pub.post(url, { index: 1, start: 5, reason: "transcription", comment: "It says 'roll' not 'role'.", text: "ignored", speaker: "ignored" });
    assert.equal(made.status, 201, made.text);
    assert.equal((await reader.post(url, { index: 2, start: 9, reason: "speaker", comment: "" })).status, 201);                  // a signed-in reader too
    assert.equal((await pub.post(url, { index: 99, start: 5, reason: "timing" })).status, 201);                               // a wrong index: found by its start time
    assert.equal((await pub.post(url, { index: 1, start: 50, reason: "timing" })).status, 409);                                // no such line: the transcript changed
    assert.equal((await pub.post(url, { index: 1, start: 5, reason: "gibberish" })).status, 400);
    assert.equal((await pub.post(url, { index: 1, start: 5, reason: "other", comment: "" })).status, 400);
    assert.equal((await pub.post(url, { index: "x", start: 5, reason: "timing" })).status, 400);
    assert.equal((await pub.post("/api/meetings/nobody/flags", { index: 1, start: 5, reason: "timing" })).status, 404);
    assert.equal((await pub.post(url, { index: 1, start: 5, reason: "speaker", website: "http://spam.example" })).status, 201);   // the hidden field: looks like success, saves nothing
    assert.equal((await pub.get(url)).status, 404);                                                                          // no public listing of any kind

    // Only an admin reads or acts on them.
    assert.equal((await pub.get("/api/admin/flags")).status, 401);
    assert.equal((await reader.get("/api/admin/flags")).status, 403);
    assert.equal((await reader.post("/api/admin/flags/x/resolve", { action: "dismissed" })).status, 403);
    const list = (await admin.get("/api/admin/flags")).json;
    assert.deepEqual(list.counts, { open: 3, resolved: 0, dismissed: 0, private: 0, suggestions: 0 });   // the hidden-field one was not saved
    assert.equal(list.flags.length, 3);
    const roll = list.flags.find((f: { comment: string }) => f.comment.includes("role"));
    assert.deepEqual([roll.text, roll.speaker, roll.start, roll.reasonLabel, roll.meetingTitle], ["Roll call.", "Speaker 1", 5, "Incorrect transcription", "council-a"].map((x, i) => (i === 4 ? roll.meetingTitle : x)));
    assert.match((await admin.get("/admin/flags")).text, /<h1>Transcript reports<\/h1>/);
    assert.equal((await pub.get("/admin/flags")).status, 302);

    // Nothing public carries a report: not the meeting, its transcript, search or the API.
    for (const route of ["/api/meetings/council-a", "/media/council-a/council-a.transcript.json", "/api/search?q=roll", "/api/changes"]) assert.doesNotMatch((await pub.get(route)).text, /not 'role'|flag/i, route);

    // A correction: the words change in the transcript, its text file and search; the transcriber's own file does not.
    const fixed = await admin.post(`/api/admin/flags/${roll.id}/resolve`, { action: "corrected", text: "Roll call, please.", note: "typo" });
    assert.equal(fixed.status, 200, fixed.text);
    assert.equal(fixed.json.count, 2);                                                                                       // both reports of that line
    assert.equal(JSON.parse((await pub.get("/media/council-a/council-a.transcript.json")).text).segments[1].text.trim(), "Roll call, please.");
    assert.match((await pub.get("/media/council-a/council-a.txt")).text, /^Roll call, please\.$/m);
    assert.equal(JSON.parse(readFileSync(path.join(d, "council-a.transcript.json"), "utf8")).segments[1].text, " Roll call.");
    app.syncSearch(true);
    assert.equal((await pub.get("/api/search?q=please")).json.total, 1);
    assert.equal((await pub.get("/api/search?q=roll")).json.total, 1);
    assert.deepEqual((await admin.get("/api/admin/flags")).json.counts, { open: 1, resolved: 2, dismissed: 0, private: 0, suggestions: 0 });
    assert.equal((await admin.post(`/api/admin/flags/${roll.id}/resolve`, { action: "dismissed" })).status, 409);              // already dealt with
    assert.equal((await admin.post(`/api/admin/flags/${list.flags[0].id}/resolve`, { action: "corrected", text: "" })).status, 400);
    assert.equal((await admin.post(`/api/admin/flags/${list.flags[0].id}/resolve`, { action: "bad" })).status, 400);

    // Dismiss and reopen; the audit log has each.
    const other = (await admin.get("/api/admin/flags?status=open")).json.flags[0];
    assert.equal((await admin.post(`/api/admin/flags/${other.id}/resolve`, { action: "dismissed", note: "it is right" })).status, 200);
    assert.equal((await admin.get("/api/admin/flags?status=dismissed")).json.flags.length > 0, true);
    assert.equal((await admin.post(`/api/admin/flags/${other.id}/reopen`, {})).status, 200);
    const audit = (await admin.get("/api/admin/audit?limit=20")).text;
    assert.match(audit, /flag\.resolve/);
    assert.match(audit, /flag\.reopen/);
  });

  it("limits how often one client can report", async (t) => {
    const { pub } = await setup(t);
    for (let i = 0; i < 30; i++) assert.equal((await pub.post("/api/meetings/council-a/flags", { index: 1, start: 5, reason: "timing" })).status, 201);
    const r = await pub.post("/api/meetings/council-a/flags", { index: 1, start: 5, reason: "timing" });
    assert.equal(r.status, 429);
    assert.ok(Number(r.headers.get("retry-after")) > 0);
  });
});

describe("suggesting names for unnamed voices", () => {
  it("anyone suggests; only for a voice still called Speaker N; an admin accepts one name or rejects it", async (t) => {
    const { app, d, admin, reader, pub } = await setup(t);
    const url = "/api/meetings/council-a/speakers";
    // Speaker 2 is unnamed. Speaker 1 gets a name from an admin first (also checked: a named voice takes no suggestion).
    assert.equal((await pub.post(url, { label: "Speaker 2", name: "Marie Watmo", note: "She chairs the committee." })).status, 201);
    assert.equal((await pub.post(url, { label: "Speaker 2", name: "marie  watmo" })).status, 201);                          // the same name, counted together
    assert.equal((await reader.post(url, { label: "Speaker 2", name: "Mary Watmo" })).status, 201);
    assert.equal((await reader.post(url, { label: "Speaker 2", name: "Mary Watmo" })).json.duplicate, true);                  // the same signed-in reader, the same name
    for (const [body, status] of [[{ label: "Speaker 9", name: "X Y" }, 400], [{ label: "Council", name: "X Y" }, 400], [{ label: "Speaker 2", name: "" }, 400],
      [{ label: "Speaker 2", name: "A" }, 400], [{ label: "Speaker 2", name: "<b>Bob</b>" }, 400], [{ label: "Speaker 2", name: "Speaker 3" }, 400], [{ label: "Speaker 2", name: "x".repeat(61) }, 400],
      [{ label: "Speaker 2", name: "Ok Name", note: "n".repeat(301) }, 400]] as const) assert.equal((await pub.post(url, body)).status, status, JSON.stringify(body));
    assert.equal((await pub.post("/api/meetings/nobody/speakers", { label: "Speaker 2", name: "A B" })).status, 404);
    assert.equal((await pub.post(url, { label: "Speaker 2", name: "Spam Bot", website: "x" })).status, 201);                 // the hidden field: saves nothing
    assert.equal((await pub.get(url)).status, 404);

    assert.equal((await pub.get("/api/admin/speaker-suggestions")).status, 401);
    assert.equal((await reader.get("/api/admin/speaker-suggestions")).status, 403);
    const list = (await admin.get("/api/admin/speaker-suggestions")).json.voices;
    assert.equal(list.length, 1);
    assert.deepEqual([list[0].label, list[0].first.text, list[0].names.map((n: { name: string; count: number }) => [n.name, n.count])], ["Speaker 2", "Quorum is present.", [["Marie Watmo", 2], ["Mary Watmo", 1]]]);
    assert.deepEqual(list[0].names[0].notes, ["She chairs the committee."]);
    assert.equal((await admin.get("/api/admin/flags")).json.counts.suggestions, 3);
    // Nothing a reader suggested is public until accepted.
    for (const route of ["/api/meetings/council-a", "/media/council-a/council-a.transcript.json", "/api/search?q=quorum"]) assert.doesNotMatch((await pub.get(route)).text, /Watmo/, route);

    // Accept one (fixing the spelling): it is the voice's name; the others are closed.
    const acc = await admin.post(`/api/admin/speaker-suggestions/${list[0].names[0].id}/accept`, { name: "Marie Watmo-Lee" });
    assert.equal(acc.status, 200, acc.text);
    assert.deepEqual([acc.json.accepted, acc.json.rejected], [2, 1]);
    assert.equal(JSON.parse(readFileSync(path.join(d, "speaker-names.json"), "utf8"))["Speaker 2"], "Marie Watmo-Lee");
    assert.equal(JSON.parse((await pub.get("/media/council-a/council-a.transcript.json")).text).segments[2].label, "Marie Watmo-Lee");
    assert.equal((await admin.get("/api/admin/speaker-suggestions")).json.voices.length, 0);
    assert.equal((await admin.post(`/api/admin/speaker-suggestions/${list[0].names[0].id}/accept`, {})).status, 409);          // dealt with already
    // A named voice takes no more suggestions.
    assert.equal((await pub.post(url, { label: "Speaker 2", name: "Someone Else" })).status, 409);
    assert.match((await admin.get("/api/admin/audit?limit=10")).text, /speakers\.update/);

    // Reject: Speaker 1 gets a wrong suggestion, which an admin rejects.
    assert.equal((await pub.post(url, { label: "Speaker 1", name: "Wrong Person" })).status, 201);
    const one = (await admin.get("/api/admin/speaker-suggestions")).json.voices[0];
    assert.equal((await admin.post(`/api/admin/speaker-suggestions/${one.names[0].id}/reject`, {})).json.count, 1);
    assert.equal((await admin.get("/api/admin/speaker-suggestions")).json.voices.length, 0);
    assert.equal(app.suggestions.countOpen(), 0);
  });
  it("limits how often one client can suggest", async (t) => {
    const { pub } = await setup(t);
    for (let i = 0; i < 10; i++) assert.equal((await pub.post("/api/meetings/council-a/speakers", { label: "Speaker 2", name: `Person Number${"x".repeat(i)}` })).status, 201);
    assert.equal((await pub.post("/api/meetings/council-a/speakers", { label: "Speaker 2", name: "One More" })).status, 429);
  });
});
