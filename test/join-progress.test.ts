/**
 * The way into a meeting is noted as it happens: trying to join, held in a lobby / waiting room, let in or not. In the capture's manifest and log, and
 * from there in the meeting's history (the same path as the recording's own events).
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { PLATFORMS } from "../src/platforms/registry.js";
import { State, type Platform } from "../src/platforms/types.js";
import { Capture, type Config } from "../src/runner.js";
import { inDays, tmpDir } from "./helpers.js";
import { Client, startApp } from "./server.js";

/** A platform whose screens follow a script, one answer per state() call (the last one repeats). */
const scripted = (states: State[]): Platform => {
  let i = 0;
  return {
    id: "lobbytest", label: "Lobby test", methods: ["stream"], savedLogin: false,
    match: (l) => l.startsWith("https://lobby.example/"), normalize: (l) => l, publicId: () => "lobby",
    create: () => ({
      needsEmail: false, onChange: () => {}, onSpeaker: () => {}, onCaption: () => {},
      open: async () => {}, close: async () => {}, advance: async () => {}, dump: async () => {},
      state: async () => states[Math.min(i++, states.length - 1)],
      input: () => ({ kind: "stream" as const, args: ["-i", "missing"], copy: true }),
    }),
  };
};
const config = (out: string, slug: string, over: Partial<Config> = {}): Config => ({
  link: "https://lobby.example/m", start: new Date(), slug, out, displayName: "Eric McNiece", auth: null, email: null, debug: false, method: "stream",
  display: "", sink: "", width: 320, height: 240, fps: 15, quality: 30, encoder: "x264", vaapiDevice: "", leadMs: 0, noShowMs: 700, archive: false,
  rejoinWaitMs: 60_000, reconnectGraceMs: 5_000, maxDurationMs: 3_600_000, pollMs: 50, retryBaseMs: 50, retryMaxMs: 100, tz: "UTC", ...over,
} as unknown as Config);
const manifest = (out: string, slug: string) => JSON.parse(readFileSync(path.join(out, slug, "manifest.json"), "utf8")) as { outcome: string; events: { event: string; [k: string]: unknown }[] };

describe("the way into a meeting, in the capture's own record", () => {
  it("notes joining, waiting to be let in, and being let in, once each", async (t) => {
    const out = tmpDir(t);
    (PLATFORMS as Platform[]).push(scripted([State.LOADING, State.PREJOIN, State.PREJOIN, State.WAITING, State.WAITING, State.IN_MEETING, State.ENDED]));
    t.after(() => { (PLATFORMS as Platform[]).pop(); });
    await new Capture(config(out, "in-ok", { noShowMs: 60_000 })).run();
    const ev = manifest(out, "in-ok").events.map((e) => e.event).filter((e) => e.startsWith("join_"));
    assert.deepEqual(ev, ["join_attempt", "join_waiting", "join_admitted"]);
    const adm = manifest(out, "in-ok").events.find((e) => e.event === "join_admitted")!;
    assert.equal(typeof adm.waitedMs, "number");
  });

  it("notes that it was never let in when the wait runs out", async (t) => {
    const out = tmpDir(t);
    (PLATFORMS as Platform[]).push(scripted([State.PREJOIN, State.WAITING]));
    t.after(() => { (PLATFORMS as Platform[]).pop(); });
    await new Capture(config(out, "in-never")).run();
    const m = manifest(out, "in-never");
    assert.equal(m.outcome, "not_started");
    const ev = m.events.map((e) => e.event).filter((e) => e.startsWith("join_"));
    assert.deepEqual(ev, ["join_attempt", "join_waiting", "join_not_admitted"]);
  });

  it("a platform that refuses the recorder is noted as refused, tried again after longer waits, then given up on", async (t) => {
    const out = tmpDir(t);
    (PLATFORMS as Platform[]).push(scripted([State.PREJOIN, State.BLOCKED]));
    t.after(() => { (PLATFORMS as Platform[]).pop(); });
    await new Capture(config(out, "in-refused", { noShowMs: 60_000, blockedRetryMs: 20 })).run();
    const m = manifest(out, "in-refused");
    const no = m.events.filter((e) => e.event === "join_not_admitted");
    assert.ok(no.every((e) => e.refused === true));
    assert.deepEqual(no.map((e) => e.retryInMs), [20, 40, 80, undefined], "doubling waits, three retries, then the last refusal ends it");
    assert.deepEqual(m.events.filter((e) => e.event === "retry_backoff").map((e) => e.ms), [20, 40, 80], "the wait is the refusal's, not the usual short backoff");
    assert.equal(m.outcome, "blocked");
  });
});

describe("the way in, in a meeting's history", () => {
  it("shows joining, waiting and being let in at the times the capture noted them, once, without the name it joined as", async (t) => {
    const cleanups: (() => unknown)[] = [];
    t.after(async () => { for (const f of cleanups.reverse()) await f(); });   // the app closes before its folder goes
    const hooks = { after: (fn: () => unknown) => cleanups.push(fn) };
    const out = path.join(tmpDir(hooks), "rec");
    const { app, base } = await startApp(hooks, out);
    const j = app.sched.add({ link: "https://zoom.us/j/87093163922?pwd=s3cret-pass", start: inDays(1), slug: "lobby-ev" });
    app.sched.cancel(j.id);
    const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const dir = path.join(out, "lobby-ev");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ slug: "lobby-ev", outcome: "not_started", output: null, parts: [], events: [
      { t: ago(40), event: "join_attempt", as: "Eric McNiece" }, { t: ago(39), event: "join_waiting" },
      { t: ago(20), event: "join_not_admitted", refused: true, retryInMs: 10 * 60_000 },
      { t: ago(10), event: "join_not_admitted", waitedMs: 29 * 60_000 }] }));
    app.checkTranscripts(); app.checkTranscripts();
    const h = (await new Client(base).get("/api/meetings/lobby-ev")).json.history as { kind: string; at: string; detail: string | null }[];
    assert.deepEqual(h.map((c) => c.kind), ["join_not_admitted", "join_not_admitted", "join_waiting", "join_started"], "once each, newest first");
    assert.match(h[0].detail ?? "", /not let in after 29 min/);
    assert.match(h[1].detail ?? "", /refused the recorder, trying again in 10 min/, "a refusal says when it will be tried again");
    assert.ok(Math.abs(Date.parse(h[3].at) - Date.parse(ago(40))) < 5000, "at the time the capture noted it");
    assert.doesNotMatch(JSON.stringify(h), /McNiece|s3cret|87093163922/);
    // Pipeline bookkeeping: on the meeting page, not in the site-wide news.
    const news = (await new Client(base).get("/api/changes?limit=100")).json as { kind: string }[];
    assert.ok(!news.some((c) => c.kind.startsWith("join_")));
  });
});
