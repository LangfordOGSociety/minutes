import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { mcpHandle, type McpBackend } from "../src/mcp.js";
import type { PublicMeeting } from "../src/site.js";
import type { App } from "../src/serve.js";
import { fixtures, LINK } from "./fixtures.js";
import { tmpDir, type HasAfter } from "./helpers.js";
import { Client, startApp } from "./server.js";

const meeting = (id: string, source: string, body: string, start: string, o: Partial<PublicMeeting> = {}): PublicMeeting => ({
  id, title: body, body, start, end: null, stage: "ready", cancelled: false, agendaUrl: null, pageUrl: null, streamUrl: null, source, sourceColor: null, documents: [], join: null,
  hasVideo: true, embed: null, hasTranscript: true, poster: null, duration: 3600, live: false, ...o });

// Local times in America/Vancouver, which since 1 Nov 2026 stays on UTC-7: 18:30 is 01:30Z the next day.
const ALL = [
  meeting("langford-council-2026-11-24", "Langford Council", "Council", "2026-11-25T01:30:00.000Z"),
  meeting("langford-cotw-2026-11-17", "Langford Council", "Committee of the Whole", "2026-11-17T18:00:00.000Z"),
  meeting("saanich-council-2026-12-08", "Saanich Council", "Council", "2026-12-09T01:30:00.000Z", { stage: "upcoming", hasVideo: false, hasTranscript: false }),
  meeting("saanich-cotw-2026-12-01", "Saanich Council", "Committee of the Whole", "2026-12-02T00:30:00.000Z", { stage: "upcoming", hasVideo: false, hasTranscript: false }),
  meeting("colwood-council-2026-12-14", "Colwood Council", "Council", "2026-12-15T01:30:00.000Z", { stage: "cancelled", cancelled: true, hasVideo: false, hasTranscript: false }),
];
const backend = (): McpBackend => ({
  tz: "America/Vancouver", now: () => Date.parse("2026-11-28T18:00:00Z"), meetings: () => ALL, url: (p) => "https://m.example" + p,
  meeting: (id) => { const p = ALL.find((m) => m.id === id); return p ? { p, history: [] } : undefined; },
  transcript: (id) => id === "langford-council-2026-11-24" ? [{ start: 5, end: 9, speaker: "Mayor Smith", text: "Call to order." }, { start: 30, end: 40, speaker: "Councillor Lee", text: "Moved by Lee." }, { start: 90, end: 99, speaker: "Mayor Smith", text: "Carried." }] : null,
  search: () => ({ total: 0, hits: [] }),
});
const call = (name: string, args: Record<string, unknown> = {}, b = backend()) => {
  const r = mcpHandle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, b) as { result: { isError: boolean; structuredContent: any; content: { text: string }[] } };
  return r.result;
};

describe("MCP tools: municipality, date and time", () => {
  it("lists municipalities with their bodies and counts", () => {
    const r = call("list_municipalities").structuredContent;
    assert.equal(r.timezone, "America/Vancouver");
    assert.deepEqual(r.municipalities.map((m: { name: string }) => m.name), ["Colwood Council", "Langford Council", "Saanich Council"]);
    const l = r.municipalities.find((m: { name: string }) => m.name === "Langford Council");
    assert.deepEqual(l.bodies, ["Committee of the Whole", "Council"]);
    assert.equal(l.past, 2); assert.equal(l.withTranscript, 2);
    assert.equal(r.municipalities.find((m: { name: string }) => m.name === "Saanich Council").upcoming, 2);
  });

  it("by municipality: a partial name matches, upcoming is the default and soonest first", () => {
    const r = call("find_meetings", { municipality: "saanich" }).structuredContent;
    assert.deepEqual(r.meetings.map((m: { id: string }) => m.id), ["saanich-cotw-2026-12-01", "saanich-council-2026-12-08"]);
    assert.equal(r.meetings[0].localDate, "2026-12-01"); assert.equal(r.meetings[0].localTime, "17:30"); assert.equal(r.meetings[0].weekday, "Tuesday");
    assert.equal(r.meetings[0].url, "https://m.example/m/saanich-cotw-2026-12-01");
  });

  it("by date: the local day, not the UTC day (18:30 on the 24th is 01:30Z on the 25th)", () => {
    const r = call("find_meetings", { date: "2026-11-24" }).structuredContent;
    assert.deepEqual(r.meetings.map((m: { id: string }) => m.id), ["langford-council-2026-11-24"]);
    assert.equal(r.meetings[0].localTime, "18:30");
    assert.equal(call("find_meetings", { date: "2026-11-25" }).structuredContent.total, 0);
  });

  it("by range, past, and time of day", () => {
    assert.deepEqual(call("find_meetings", { from: "2026-11-01", to: "2026-11-30" }).structuredContent.meetings.map((m: { id: string }) => m.id), ["langford-cotw-2026-11-17", "langford-council-2026-11-24"]);
    assert.deepEqual(call("find_meetings", { when: "past" }).structuredContent.meetings.map((m: { id: string }) => m.id), ["langford-council-2026-11-24", "langford-cotw-2026-11-17"], "newest first");
    // Evenings only: the 11:00 committee drops out.
    assert.deepEqual(call("find_meetings", { from: "2026-11-01", to: "2026-12-31", after_time: "18:00" }).structuredContent.meetings.map((m: { id: string }) => m.id),
      ["langford-council-2026-11-24", "saanich-council-2026-12-08", "colwood-council-2026-12-14"]);
    assert.deepEqual(call("find_meetings", { from: "2026-11-01", to: "2026-12-31", before_time: "12:00" }).structuredContent.meetings.map((m: { id: string }) => m.id), ["langford-cotw-2026-11-17"]);
    const c = call("find_meetings", { municipality: "Colwood", when: "all" }).structuredContent.meetings[0];
    assert.equal(c.status, "cancelled");
  });

  it("by body, query and paging; bad input is a tool error, not a crash", () => {
    assert.deepEqual(call("find_meetings", { body: "committee", when: "all" }).structuredContent.meetings.map((m: { id: string }) => m.id), ["langford-cotw-2026-11-17", "saanich-cotw-2026-12-01"]);
    const p = call("find_meetings", { when: "all", limit: 2 }).structuredContent;
    assert.equal(p.meetings.length, 2); assert.equal(p.total, 5); assert.equal(p.nextOffset, 2);
    assert.equal(call("find_meetings", { when: "all", limit: 2, offset: 4 }).structuredContent.meetings.length, 1);
    for (const bad of [{ date: "tomorrow" }, { after_time: "6pm" }, { from: "2026-12-05", to: "2026-12-01" }, { when: "someday" }, { municipality: 5 }, { nope: 1 }]) {
      const r = call("find_meetings", bad);
      assert.equal(r.isError, true, JSON.stringify(bad));
      assert.ok(r.content[0].text.length > 5);
    }
  });

  it("get_meeting and get_transcript: a stretch, in pieces, and clear errors", () => {
    const m = call("get_meeting", { id: "langford-council-2026-11-24" }).structuredContent;
    assert.equal(m.title, "Council"); assert.equal(m.durationText, "1 h 0 min");
    assert.equal(call("get_meeting", { id: "nope" }).isError, true);
    const t = call("get_transcript", { id: "langford-council-2026-11-24" }).structuredContent;
    assert.equal(t.text, "[00:00:05] Mayor Smith: Call to order.\n[00:00:30] Councillor Lee: Moved by Lee.\n[00:01:30] Mayor Smith: Carried.");
    const mid = call("get_transcript", { id: "langford-council-2026-11-24", from_seconds: 20, to_seconds: 60 }).structuredContent;
    assert.equal(mid.text, "[00:00:30] Councillor Lee: Moved by Lee.");
    const first = call("get_transcript", { id: "langford-council-2026-11-24", max_chars: 500 }).structuredContent;
    assert.equal(first.nextFromSeconds, undefined);   // all fits in one piece
    assert.equal(call("get_transcript", { id: "saanich-council-2026-12-08" }).isError, true, "no transcript yet");
  });
});

describe("MCP protocol", () => {
  const b = backend();
  const msg = (m: unknown) => mcpHandle(m, b) as any;
  it("initialize, tools/list, ping, notifications, errors", () => {
    const i = msg({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
    assert.equal(i.result.protocolVersion, "2025-03-26"); assert.ok(i.result.capabilities.tools);
    assert.equal(msg({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } }).result.protocolVersion, "2025-06-18");
    const l = msg({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    assert.deepEqual(l.result.tools.map((t: { name: string }) => t.name), ["list_municipalities", "find_meetings", "get_meeting", "get_transcript", "search_transcripts"]);
    assert.ok(l.result.tools.every((t: any) => t.annotations.readOnlyHint === true && t.inputSchema.type === "object"));
    assert.deepEqual(msg({ jsonrpc: "2.0", id: 4, method: "ping" }).result, {});
    assert.equal(msg({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
    assert.equal(msg({ jsonrpc: "2.0", id: 5, method: "nope" }).error.code, -32601);
    assert.equal(msg({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "nope" } }).error.code, -32602);
    assert.equal(msg("hello").error.code, -32600);
    assert.equal(msg([{ jsonrpc: "2.0", id: 7, method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }]).length, 1);
  });
});

describe("MCP over HTTP: public data only", () => {
  let app: App, base: string;
  const cleanups: (() => unknown)[] = [];
  before(async () => {
    const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
    const out = path.join(tmpDir(hooks), "rec");
    ({ app, base } = await startApp(hooks, out));
    fixtures(app, out);
    app.syncSearch(true);
  });
  after(async () => { for (const f of cleanups.reverse()) await f(); });
  const rpc = (c: Client, name: string, args: Record<string, unknown> = {}) =>
    c.post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });

  it("answers JSON-RPC at /mcp without a sign-in, and never shows hidden meetings, links or passcodes", async () => {
    const c = new Client(base);
    const init = await c.post("/mcp", { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
    assert.equal(init.status, 200); assert.equal(init.json.result.serverInfo.name, "minutes");
    assert.equal(init.headers.get("access-control-allow-origin"), "*");
    const found = await rpc(c, "find_meetings", { when: "all", limit: 50 });
    const ids = found.json.result.structuredContent.meetings.map((m: { id: string }) => m.id);
    assert.ok(ids.includes("council-a")); assert.ok(!ids.includes("hidden-b") && !ids.includes("orphan-c"), ids.join(","));
    const one = await rpc(c, "get_meeting", { id: "council-a" });
    assert.doesNotMatch(one.text, /pwd|429539|87093163922|manifest|capture\.log/);
    assert.equal((await rpc(c, "get_meeting", { id: "hidden-b" })).json.result.isError, true);
    const t = await rpc(c, "get_transcript", { id: "council-a" });
    assert.match(t.json.result.structuredContent.text, /Call to order\./);
    assert.equal((await rpc(c, "get_transcript", { id: "hidden-b" })).json.result.isError, true);
    const s = await rpc(c, "search_transcripts", { query: "order" });
    assert.equal(s.json.result.structuredContent.hits[0].meetingId, "council-a");
    assert.match(s.json.result.structuredContent.hits[0].url, /\/m\/council-a\?t=1$/);
  });

  it("other methods and media types are refused; a cross-site page may post (it has no cookies to abuse)", async () => {
    const c = new Client(base);
    assert.equal((await c.get("/mcp")).status, 405);
    const r = await fetch(base + "/mcp", { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
    assert.equal(r.status, 415);
    const bad = await fetch(base + "/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{nope" });
    assert.equal(bad.status, 400); assert.equal((await bad.json() as any).error.code, -32700);
    const note = await fetch(base + "/mcp", { method: "POST", headers: { "content-type": "application/json", origin: "https://elsewhere.example" }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
    assert.equal(note.status, 202);
    const pre = await fetch(base + "/mcp", { method: "OPTIONS" });
    assert.equal(pre.status, 204); assert.match(pre.headers.get("access-control-allow-methods") ?? "", /POST/);
  });
});
