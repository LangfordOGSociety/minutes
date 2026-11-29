/**
 * #10/#11: what feed runs do to meetings and captures, through the real
 * server: change tracking, the suspect valve, policies, dedup, the review
 * queue, merge/split.
 */
import assert from "node:assert/strict";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { slugify } from "../src/feeds/sync.js";
import { tmpDir, type HasAfter } from "./helpers.js";
import { fakeSource } from "./fixtures.js";
import { Client, startApp } from "./server.js";

const ZOOM = "https://zoom.us/j/87093163922?pwd=429539";
const ZOOM2 = "https://zoom.us/j/81234567890?pwd=111222";
const at = (hoursFromNow: number) => new Date(Math.round((Date.now() + hoursFromNow * 3_600_000) / 60_000) * 60_000).toISOString();

/** An archive import is due at once and launches a capture process: wait for it to end (here, to fail: there is no capture binary) so nothing runs on after the test. */
async function settle(app: { sched: { list(): { status: string }[] } }) {
  for (let i = 0; i < 200 && app.sched.list().some((j) => ["scheduled", "queued", "running", "stopping"].includes(j.status)); i++) await new Promise((r) => setTimeout(r, 20));
}

async function setup(t: TestContext, policy: string) {
  const cleanups: (() => unknown)[] = [];
  t.after(async () => { for (const f of cleanups.reverse()) await f(); });
  const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
  const src = await fakeSource(hooks);
  const { app, base } = await startApp(hooks, path.join(tmpDir(hooks), "rec"), { pollFeeds: false });
  await app.accounts.create({ email: "admin@example.com", role: "admin", password: "admin password 1" });
  const admin = new Client(base);
  await admin.login("admin@example.com", "admin password 1");
  const feed = (await admin.post("/api/admin/feeds", { name: "Langford", parser: "test-json", config: { url: src.url }, slugPrefix: "langford", policy })).json;
  const run = async () => {
    src.state.etag = String(Math.random());   // defeat the 304
    return (await admin.post(`/api/admin/feeds/${feed.id}/run`)).json.outcome;
  };
  const meetings = async (view = "upcoming") => (await admin.get(`/api/admin/meetings?view=${view}`)).json as any[];
  const byTitle = async (title: string) => (await meetings()).find((m) => m.title === title);
  return { app, admin, src, feed, run, meetings, byTitle };
}

describe("feed sync", () => {
  it("auto: schedules with a link, waits for one, lists past and cancelled; follows time and link changes", async (t) => {
    const { app, src, run, byTitle, admin, feed } = await setup(t, "auto");
    src.state.meetings = [
      { id: "m1", title: "Council Meeting", body: "Council Meeting", start: at(48), link: ZOOM },
      { id: "m2", title: "Committee of the Whole", body: "Committee of the Whole", start: at(72) },
      { id: "m3", title: "Last week", start: at(-24 * 7), link: ZOOM },
      { id: "m4", title: "Called off", start: at(96), link: ZOOM2, cancelled: true },
    ];
    const o1 = await run();
    assert.deepEqual([o1.status, o1.items, o1.changes], ["ok", 4, 4]);
    const m1 = await byTitle("Council Meeting");
    assert.equal(m1.capture.status, "scheduled");
    assert.match(m1.slug, /^langford-council-meeting-\d{4}-\d\d-\d\d$/);
    assert.equal(m1.link, "Zoom 87093163922");
    assert.equal((await byTitle("Committee of the Whole")).capture, null);
    assert.equal((await byTitle("Called off")).status, "cancelled");
    assert.equal((await byTitle("Called off")).capture, null);
    assert.equal(app.sched.list().length, 1);

    // Moved an hour later, a new link, and m2 gets its link.
    // Ten minutes off, not an hour: an hour crosses local midnight at some times of day, which is a date change, not a time change.
    // (Ten minutes earlier if later would cross midnight too.)
    const day = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver" }).format(new Date(iso));
    const base48 = Math.round(Date.parse(at(48)) / 60_000) * 60_000;
    const later = new Date(day(new Date(base48 + 10 * 60_000).toISOString()) === day(new Date(base48).toISOString()) ? base48 + 10 * 60_000 : base48 - 10 * 60_000).toISOString();
    src.state.meetings[0] = { ...src.state.meetings[0] as object, start: later, link: ZOOM2, title: "Council Meeting (rescheduled)" } as never;
    (src.state.meetings[1] as { link?: string }).link = ZOOM;
    const o2 = await run();
    assert.equal(o2.status, "ok");
    const job = app.sched.get(m1.capture.id)!;
    assert.equal(job.start, later);
    assert.equal(job.link, "https://zoom.us/j/81234567890?pwd=111222");
    assert.equal(job.status, "scheduled");
    assert.equal((await byTitle("Committee of the Whole")).capture.status, "scheduled");
    const hist = (await admin.get(`/api/admin/meetings/${m1.id}/changes`)).json;
    assert.deepEqual(hist.map((c: { kind: string }) => c.kind).sort(), ["added", "details_changed", "link_changed", "time_changed"]);
    assert.equal(hist.find((c: { kind: string }) => c.kind === "time_changed").effect, `capture ${m1.slug} moved`);
    assert.deepEqual(hist.find((c: { kind: string }) => c.kind === "link_changed").after, { link: "Zoom 81234567890" });
    // Nothing secret in the history or the lists.
    const feedChanges = (await admin.get(`/api/admin/feeds/${feed.id}/changes`)).text;
    assert.doesNotMatch(feedChanges + JSON.stringify(await admin.get("/api/admin/meetings")), /429539|111222/);

    // Same result again: unchanged, nothing new.
    src.state.etag = "x";
    assert.equal((await run()).status, "unchanged");

    // Cancelled: the capture goes. Back on: a new one.
    (src.state.meetings[0] as { cancelled?: boolean }).cancelled = true;
    await run();
    assert.equal(app.sched.get(m1.capture.id)!.status, "cancelled");
    assert.equal((await byTitle("Council Meeting (rescheduled)")).status, "cancelled");
    (src.state.meetings[0] as { cancelled?: boolean }).cancelled = false;
    await run();
    const back = await byTitle("Council Meeting (rescheduled)");
    assert.equal(back.status, "scheduled");
    assert.equal(back.capture.status, "scheduled");
    assert.equal(back.capture.slug, `${m1.slug}-2`);
  });

  it("removed meetings are only flagged; a run losing most of them is suspect and applies nothing", async (t) => {
    const { app, src, run, byTitle, feed, admin } = await setup(t, "auto");
    src.state.meetings = [
      { id: "a", title: "A", start: at(24), link: ZOOM },
      { id: "b", title: "B", start: at(48) },
      { id: "c", title: "C", start: at(72) },
    ];
    await run();
    const a = await byTitle("A");
    // One of three gone: flagged, the capture stays.
    src.state.meetings = src.state.meetings.filter((m) => (m as { id: string }).id !== "a");
    assert.equal((await run()).status, "ok");
    const a2 = await byTitle("A");
    assert.ok(a2.removedAt);
    assert.equal(app.sched.get(a.capture.id)!.status, "scheduled");
    // The parser breaks and returns nothing: suspect, nothing applied, retried next time.
    src.state.meetings = [];
    const o = await run();
    assert.equal(o.status, "suspect");
    assert.match(o.note, /would remove 2 of 2 upcoming meetings/);
    assert.equal((await byTitle("B")).removedAt, null);
    const f = (await admin.get("/api/admin/feeds")).json.feeds.find((x: { id: string }) => x.id === feed.id);
    assert.equal(f.runs[0].status, "suspect");
    assert.equal((await run()).status, "suspect");   // not "unchanged": a suspect result isn't accepted
    // A back: returned.
    src.state.meetings = [{ id: "a", title: "A", start: at(24), link: ZOOM }, { id: "b", title: "B", start: at(48) }, { id: "c", title: "C", start: at(72) }];
    await run();
    assert.equal((await byTitle("A")).removedAt, null);
  });

  it("review: new meetings wait; approve schedules, reject never; audited", async (t) => {
    const { app, src, run, meetings, admin } = await setup(t, "review");
    src.state.meetings = [
      { id: "r1", title: "Council", start: at(48), link: ZOOM },
      { id: "r2", title: "Board", start: at(50), link: ZOOM2 },
      { id: "r3", title: "Committee", start: at(52) },
    ];
    await run();
    const queue = await meetings("review");
    assert.equal(queue.length, 3);
    assert.equal(app.sched.list().length, 0);
    const [r1, r2, r3] = ["Council", "Board", "Committee"].map((t) => queue.find((m: { title: string }) => m.title === t));
    const ok = await admin.post(`/api/admin/meetings/${r1.id}/approve`);
    assert.equal(ok.json.meeting.capture.status, "scheduled");
    assert.equal((await admin.post(`/api/admin/meetings/${r2.id}/reject`)).json.meeting.review, "rejected");
    assert.match((await admin.post(`/api/admin/meetings/${r3.id}/approve`)).json.effect, /once a link is published/);
    assert.equal((await meetings("review")).length, 0);
    // r3's link arrives later: approved, so it's captured; r2's link changes: still rejected.
    (src.state.meetings[2] as { link?: string }).link = "https://zoom.us/j/89999999999";
    (src.state.meetings[1] as { link?: string }).link = ZOOM;
    await run();
    assert.equal((await meetings()).find((m: { id: string }) => m.id === r3.id).capture.status, "scheduled");
    assert.equal((await meetings()).find((m: { id: string }) => m.id === r2.id).capture, null);
    assert.deepEqual(app.audit.list({ action: "meeting" }).map((e) => e.action), ["meeting.approve", "meeting.reject", "meeting.approve"]);
  });

  it("list_only never captures", async (t) => {
    const { app, src, run, meetings } = await setup(t, "list_only");
    src.state.meetings = [{ id: "l1", title: "Council", start: at(48), link: ZOOM }];
    await run();
    assert.equal((await meetings()).length, 1);
    assert.equal(app.sched.list().length, 0);
  });

  it("dedup: same link as a hand-scheduled capture, or same body within 15 min; merge and split", async (t) => {
    const { app, src, run, byTitle, admin } = await setup(t, "auto");
    const start = at(48);
    const manual = app.sched.add({ link: ZOOM, start, slug: "council-by-hand" });
    src.state.meetings = [
      { id: "d1", title: "Council Meeting", body: "Council Meeting", start: at(48 + 0.1), link: ZOOM },
      { id: "d2", title: "Committee", body: "Committee", start: at(72), link: ZOOM2 },
    ];
    await run();
    const d1 = await byTitle("Council Meeting");
    assert.equal(d1.duplicateOf.slug, "council-by-hand");
    assert.equal(d1.capture, null);
    assert.equal(app.sched.list().filter((j) => j.status === "scheduled").length, 2);   // the manual one and d2

    // A second city's feed can use the same body without becoming this meeting.
    const src2 = await fakeSource({ after: (fn) => t.after(fn as () => void) });
    src2.state.meetings = [{ id: "y1", title: "Committee (YouTube)", body: "committee", start: at(72 + 1 / 6) }];
    const f2 = (await admin.post("/api/admin/feeds", { name: "YouTube", parser: "test-json", config: { url: src2.url }, slugPrefix: "yt", policy: "auto" })).json;
    await admin.post(`/api/admin/feeds/${f2.id}/run`);
    const y1 = await byTitle("Committee (YouTube)");
    assert.equal(y1.duplicateOf, null);

    // The same municipality (same folder prefix) still dedups on the body.
    const src3 = await fakeSource({ after: (fn) => t.after(fn as () => void) });
    src3.state.meetings = [{ id: "c1", title: "Committee again", body: "committee", start: at(72 + 1 / 6) }];
    const f3 = (await admin.post("/api/admin/feeds", { name: "Langford again", parser: "test-json", config: { url: src3.url }, slugPrefix: "langford", policy: "auto" })).json;
    await admin.post(`/api/admin/feeds/${f3.id}/run`);
    const c1 = await byTitle("Committee again");
    assert.equal(c1.duplicateOf.title, "Committee");

    // Split it, then merge it back by hand.
    const s = await admin.post(`/api/admin/meetings/${c1.id}/split`);
    assert.equal(s.json.meeting.duplicateOf, null);
    const d2 = await byTitle("Committee");
    const m = await admin.post(`/api/admin/meetings/${c1.id}/merge`, { into: d2.id });
    assert.equal(m.json.meeting.duplicateOf.id, d2.id);
    assert.equal((await admin.post(`/api/admin/meetings/${c1.id}/merge`, { into: c1.id })).status, 409);
    assert.ok(manual);
  });

  it("a new external id with the same title and local day stays the same meeting", async (t) => {
    const { app, src, run, meetings } = await setup(t, "auto");
    const a = at(48), b = at(96);
    src.state.meetings = [
      { id: "old-a", title: "Council Meeting", body: "Council", start: a, link: ZOOM },
      { id: "old-b", title: "Committee", body: "Committee", start: b, link: ZOOM2 },
    ];
    await run();
    const before = await meetings();
    const day = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver" }).format(new Date(iso));
    const shift = (iso: string) => {
      const t0 = Date.parse(iso);
      const plus = new Date(t0 + 30 * 60_000).toISOString();
      return day(plus) === day(iso) ? plus : new Date(t0 - 30 * 60_000).toISOString();
    };
    src.state.meetings = [
      { id: "new-a", title: "Council Meeting", body: "Council", start: shift(a), link: ZOOM },
      { id: "new-b", title: "Committee", body: "Committee", start: shift(b), link: ZOOM2 },
    ];
    const o = await run();
    assert.equal(o.status, "ok");
    const after = await meetings();
    assert.equal(after.length, 2);
    for (const m of before) assert.ok(after.some((x: { id: string }) => x.id === m.id));
    assert.equal(app.sched.meetings.get(before.find((m: { title: string }) => m.title === "Council Meeting").id)!.externalId, "new-a");
    assert.equal(app.sched.meetings.get(before.find((m: { title: string }) => m.title === "Committee").id)!.externalId, "new-b");
    assert.equal((await run()).status, "unchanged");
  });

  it("a schedule that throws is tried again, not stored as a finished result", async (t) => {
    const { app, src, run } = await setup(t, "auto");
    src.state.meetings = [{ id: "j1", title: "Council Meeting", body: "Council", start: at(48), link: ZOOM }];
    const orig = app.sched.scheduleMeeting.bind(app.sched);
    app.sched.scheduleMeeting = () => { throw new Error("disk full"); };
    t.after(() => { app.sched.scheduleMeeting = orig; });
    const o = await run();
    assert.equal(o.status, "ok");
    assert.equal(app.sched.list().some((j) => j.status === "scheduled"), false);
    app.sched.scheduleMeeting = orig;
    const again = await run();
    assert.equal(again.status, "ok");
    assert.equal(app.sched.list().filter((j) => j.status === "scheduled").length, 1);
  });

  it("preview shows what would change, saving nothing", async (t) => {
    const { app, src, admin, feed } = await setup(t, "auto");
    src.state.meetings = [{ id: "p1", title: "Council", start: at(48), link: ZOOM }];
    const pv = await admin.post("/api/admin/feeds/preview", { parser: "test-json", config: { url: src.url }, feedId: feed.id });
    assert.deepEqual(pv.json.changes.changes.map((c: { kind: string; effect: string }) => [c.kind, c.effect]), [["added", "capture scheduled"]]);
    assert.equal(app.sched.meetings.list().length, 0);
    assert.equal(app.sched.list().length, 0);
  });

  it("history: announcement, date vs time changes in local time, documents posted, retitled, pulled", async (t) => {
    const { app, src, run, byTitle, admin } = await setup(t, "review");
    // 2027-01-12 17:30 in Vancouver (UTC-7).
    const doc = (title: string, n: number, type = "AdditionalDocuments") => ({ title, type, url: `https://example.ca/doc/${n}` });
    src.state.meetings = [{ id: "h1", title: "Council Meeting", body: "Council Meeting", start: "2027-01-13T00:30:00.000Z",
      documents: [doc("Dial in Instructions", 1)] }];
    await run();
    const m = await byTitle("Council Meeting");
    const history = async () => ((await admin.get(`/api/admin/meetings/${m.id}/changes`)).json as any[]).reverse();
    let h = await history();
    assert.deepEqual(h.map((c) => c.kind), ["added"]);        // the first document list isn't news
    assert.equal(h[0].after.local, "2027-01-12 17:30");
    assert.equal(h[0].after.documents, 1);

    // Same day, later; then another day.
    src.state.meetings[0] = { ...src.state.meetings[0] as object, start: "2027-01-13T01:30:00.000Z" } as never;
    await run();
    src.state.meetings[0] = { ...src.state.meetings[0] as object, start: "2027-01-20T01:30:00.000Z" } as never;
    await run();
    h = await history();
    assert.deepEqual(h.slice(1).map((c) => [c.kind, c.before.local, c.after.local]), [
      ["time_changed", "2027-01-12 17:30", "2027-01-12 18:30"],
      ["date_changed", "2027-01-12 18:30", "2027-01-19 18:30"],
    ]);

    // Agenda posted and the notice retitled; then the notice pulled.
    (src.state.meetings[0] as { documents: unknown[] }).documents = [doc("Dial-in Instructions (updated)", 1), doc("Agenda (PDF)", 2, "Agenda")];
    await run();
    (src.state.meetings[0] as { documents: unknown[] }).documents = [doc("Agenda (PDF)", 2, "Agenda")];
    await run();
    h = await history();
    assert.deepEqual(h.slice(3).map((c) => [c.kind, (c.after ?? c.before).title]), [
      ["document_changed", "Dial-in Instructions (updated)"],
      ["document_added", "Agenda (PDF)"],
      ["document_removed", "Dial-in Instructions (updated)"],
    ]);
    assert.equal(h[3].before.title, "Dial in Instructions");
    assert.deepEqual(app.sched.meetings.get(m.id)!.documents, [doc("Agenda (PDF)", 2, "Agenda")]);

    // A meeting stored before documents were tracked: its first list is stored quietly.
    const stored = app.sched.meetings.get(m.id)!;
    stored.documents = undefined;
    app.sched.meetings.save(stored);
    (src.state.meetings[0] as { documents: unknown[] }).documents = [doc("Agenda (PDF)", 2, "Agenda"), doc("Minutes", 3, "PostMinutes")];
    await run();
    assert.equal((await history()).length, 6);
    assert.equal(app.sched.meetings.get(m.id)!.documents?.length, 2);
  });

  it("join link and stream page: detected or not, shown without the passcode, changes logged", async (t) => {
    const { src, run, byTitle, admin } = await setup(t, "list_only");
    src.state.meetings = [
      { id: "s1", title: "Council", start: at(48), link: ZOOM },
      { id: "s2", title: "Committee", start: at(72) },
    ];
    await run();
    const council = await byTitle("Council"), cttee = await byTitle("Committee");
    assert.deepEqual(council.joinLink, { label: "Zoom 87093163922", url: "https://zoom.us/j/87093163922", passcode: true });
    assert.equal(council.streamUrl, null);
    assert.equal(cttee.joinLink, null);
    // The stream page appears later.
    (src.state.meetings[1] as { streamUrl?: string }).streamUrl = "https://saanich.ca.granicus.com/MediaPlayer.php?view_id=1&event_id=901";
    await run();
    assert.equal((await byTitle("Committee")).streamUrl, "https://saanich.ca.granicus.com/MediaPlayer.php?view_id=1&event_id=901");
    const h = (await admin.get(`/api/admin/meetings/${cttee.id}/changes`)).json;
    assert.deepEqual(h[0].after, { streamUrl: "https://saanich.ca.granicus.com/MediaPlayer.php?view_id=1&event_id=901" });
    assert.doesNotMatch(JSON.stringify((await admin.get("/api/admin/meetings")).json), /429539/);
  });

  it("archived video: a meeting that's over with its Granicus video published is imported, within 45 days, once, per policy", async (t) => {
    const CLIP = "https://saanich.ca.granicus.com/MediaPlayer.php?clip_id=1356";
    const CLIP2 = "https://saanich.ca.granicus.com/MediaPlayer.php?clip_id=1357";
    const { app, src, run, admin } = await setup(t, "auto");
    src.state.meetings = [
      { id: "a", title: "Last week's council", start: at(-24 * 7), link: CLIP },
      { id: "b", title: "Two months ago", start: at(-24 * 60), link: CLIP2 },                       // too old to import
      { id: "c", title: "Last week, on Zoom", start: at(-24 * 7), link: ZOOM },                      // over, and no video: listed only
      { id: "d", title: "Last week, no link yet", start: at(-24 * 6) },
    ];
    await run();
    const jobs = () => app.sched.list().map((j) => j.slug);
    const meetings = (await admin.get("/api/admin/meetings?view=recent")).json as { id: string; title: string; slug: string; link: string | null; capture: { slug: string } | null }[];
    const by = (title: string) => meetings.find((m) => m.title === title)!;
    assert.match(by("Last week's council").capture?.slug ?? "", /^langford-last-week-s-council-/);
    assert.equal(by("Last week's council").link, "Granicus saanich clip 1356");
    for (const title of ["Two months ago", "Last week, on Zoom", "Last week, no link yet"]) assert.equal(by(title).capture, null, title);
    assert.equal(jobs().length, 1);
    const imported = app.sched.list()[0];
    assert.equal(imported.link, "https://saanich.ca.granicus.com/player/clip/1356");
    assert.equal(imported.start, app.sched.meetings.get(imported.meetingRef)!.start);                // the meeting keeps its real date
    const history = (await admin.get(`/api/admin/meetings/${by("Last week's council").id}/changes`)).json;
    assert.match(history.find((c: { kind: string }) => c.kind === "added").effect, /capture langford-last-week-s-council-.* scheduled/);
    // Running again changes nothing; a link that turns up later on a meeting that's over is imported too.
    await run();
    assert.equal(jobs().length, 1);
    src.state.meetings[3] = { ...src.state.meetings[3] as object, link: "https://saanich.ca.granicus.com/MediaPlayer.php?clip_id=1360" } as never;
    await run();
    assert.equal(jobs().length, 2);
    const d = ((await admin.get("/api/admin/meetings?view=recent")).json as typeof meetings).find((m) => m.title === "Last week, no link yet")!;
    assert.match((await admin.get(`/api/admin/meetings/${d.id}/changes`)).json.find((c: { kind: string }) => c.kind === "link_changed").effect, /capture .* scheduled|capture scheduled/);
    // Already recorded: a finished capture means no second import, even if the link changes or it's scheduled by hand.
    await settle(app);
    const done = app.sched.list().find((j) => j.meetingRef === by("Last week's council").id)!;
    (app.sched as unknown as { jobs: { id: string; status: string }[] }).jobs.find((j) => j.id === done.id)!.status = "done";
    assert.throws(() => app.sched.scheduleMeeting(by("Last week's council").id), /already been recorded/);
    await settle(app);
  });

  it("archived video under review waits for approval; under list_only it's only listed", async (t) => {
    const CLIP = "https://saanich.ca.granicus.com/MediaPlayer.php?clip_id=1356";
    const r = await setup(t, "review");
    r.src.state.meetings = [{ id: "a", title: "Last week's council", start: at(-24 * 7), link: CLIP }];
    await r.run();
    const [m] = (await r.admin.get("/api/admin/meetings?view=review")).json as { id: string; review: string }[];
    assert.equal(m.review, "pending");
    assert.equal(r.app.sched.list().length, 0);
    const ap = await r.admin.post(`/api/admin/meetings/${m.id}/approve`);
    assert.equal(ap.status, 200);
    assert.match(ap.json.effect, /capture langford-last-week-s-council-.* scheduled/);
    assert.equal(r.app.sched.list().length, 1);
    const l = await setup(t, "list_only");
    l.src.state.meetings = [{ id: "a", title: "Last week's council", start: at(-24 * 7), link: CLIP }];
    await l.run();
    assert.equal(l.app.sched.list().length, 0);
    await settle(r.app);
  });

  it("slugs", () => {
    assert.equal(slugify("Parks, Recreation & Culture Committee"), "parks-recreation-and-culture-committee");
    assert.equal(slugify("Séance du conseil"), "seance-du-conseil");
    assert.equal(slugify("!!!"), "meeting");
  });
});
