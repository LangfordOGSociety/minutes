/**
 * An MCP (Model Context Protocol) endpoint, `POST /mcp`: tools for asking about meetings by municipality, date and time of day.
 *
 * Streamable HTTP, JSON-RPC 2.0, plain JSON responses (no streaming, no sessions, no server-initiated messages). Read only and public:
 * it can return exactly what the public site shows (the public model, the public history, the public transcript) and nothing else, so it
 * has no sign-in and takes no cookies. The server hands this module a `McpBackend` of already-public data; nothing here reads a file
 * or the database itself, which is also what keeps it testable.
 *
 * Tools: list_municipalities, find_meetings, get_meeting, get_transcript, search_transcripts.
 */
import { zonedTime } from "./feeds/time.js";
import type { PublicChange, PublicMeeting } from "./site.js";

export const MCP_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER = { name: "minutes", title: "minutes: public meeting recordings and transcripts", version: "0.2.0" };

export interface TranscriptLine { start: number; end: number; speaker: string; text: string }
export interface SearchHit { meetingId: string; t: number; speaker: string | null; text: string; title: string; municipality: string | null; start: string }

export interface McpBackend {
  /** The server's timezone (IANA): dates and times in the tools are local to it. */
  tz: string;
  now(): number;
  /** Every public meeting. */
  meetings(): PublicMeeting[];
  /** One public meeting by slug, with its public history; undefined when there is none. */
  meeting(id: string): { p: PublicMeeting; history: PublicChange[] } | undefined;
  /** The public transcript (speaker names applied), or null when there isn't one. */
  transcript(id: string): TranscriptLine[] | null;
  search(q: string, o: { municipality?: string; body?: string; from?: Date; to?: Date; limit: number }): { total: number; hits: SearchHit[] };
  /** An absolute address on this site for a path ("/m/slug"), or the path when the site's address isn't known. */
  url(path: string): string;
}

interface Tool {
  name: string; title: string; description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
  run(a: Record<string, unknown>, b: McpBackend): unknown;
}

class ToolError extends Error {}

const DAY = "YYYY-MM-DD, in the municipality's local time";
const str = (a: Record<string, unknown>, k: string, max = 200): string | undefined => {
  const v = a[k];
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new ToolError(`${k} must be text`);
  return v.trim().slice(0, max) || undefined;
};
const num = (a: Record<string, unknown>, k: string, d: number, lo: number, hi: number): number => {
  const v = a[k];
  if (v === undefined || v === null) return d;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ToolError(`${k} must be a number`);
  return Math.min(Math.max(Math.floor(v), lo), hi);
};
const dayArg = (a: Record<string, unknown>, k: string): { y: number; m: number; d: number } | undefined => {
  const s = str(a, k, 10);
  if (!s) return undefined;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) throw new ToolError(`${k} must be a date as YYYY-MM-DD (got "${s}")`);
  return { y: +m[1], m: +m[2], d: +m[3] };
};
const clockArg = (a: Record<string, unknown>, k: string): number | undefined => {
  const s = str(a, k, 5);
  if (!s) return undefined;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m || +m[1] > 23 || +m[2] > 59) throw new ToolError(`${k} must be a time as HH:MM, 24-hour (got "${s}")`);
  return +m[1] * 60 + +m[2];
};

/** A moment as the municipality reads it: "2026-12-14", "18:30", "Monday". */
function local(iso: string, tz: string): { date: string; time: string; weekday: string; minutes: number } {
  const p: Record<string, string> = {};
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "long" })
    .formatToParts(new Date(iso)).forEach((x) => { p[x.type] = x.value; });
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, weekday: p.weekday, minutes: +p.hour * 60 + +p.minute };
}

const clock = (s: number) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`; };

function summary(p: PublicMeeting, b: McpBackend) {
  const l = local(p.start, b.tz);
  return {
    id: p.id, title: p.title, municipality: p.source, body: p.body, start: p.start, localDate: l.date, localTime: l.time, weekday: l.weekday, timezone: b.tz,
    status: p.cancelled ? "cancelled" : p.stage, hasVideo: p.hasVideo || !!p.embed, hasTranscript: p.hasTranscript, url: b.url(`/m/${encodeURIComponent(p.id)}`),
  };
}

const TOOLS: Tool[] = [
  {
    name: "list_municipalities", title: "List municipalities",
    description: "The municipalities this server follows, each with the committees and bodies that meet (Council, Committee of the Whole, ...), how many meetings are upcoming and past, and how many have a transcript. Use it first to learn the exact names the other tools expect.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run(_a, b) {
      const now = b.now(), by = new Map<string, { bodies: Set<string>; upcoming: number; past: number; withTranscript: number }>();
      for (const p of b.meetings()) {
        const k = p.source ?? "(entered by hand)";
        const e = by.get(k) ?? { bodies: new Set<string>(), upcoming: 0, past: 0, withTranscript: 0 };
        if (p.body) e.bodies.add(p.body);
        if (Date.parse(p.start) >= now - 3 * 3_600_000 && !p.hasVideo) e.upcoming++; else e.past++;
        if (p.hasTranscript) e.withTranscript++;
        by.set(k, e);
      }
      return { timezone: b.tz, municipalities: [...by].sort((x, y) => x[0].localeCompare(y[0])).map(([name, e]) => ({ name, bodies: [...e.bodies].sort(), upcoming: e.upcoming, past: e.past, withTranscript: e.withTranscript })) };
    },
  },
  {
    name: "find_meetings", title: "Find meetings",
    description: "Meetings of a municipality by date and time of day. All dates and times are local to the municipality (see timezone in the result). With no dates it lists what is coming up; give `when: \"past\"` for earlier meetings, or any of date, from, to for a range. Each result has an id for get_meeting and get_transcript.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      municipality: { type: "string", description: "Municipality name as in list_municipalities, e.g. \"Saanich Council\". Case does not matter; a partial name such as \"Saanich\" also matches." },
      body: { type: "string", description: "Committee or body, e.g. \"Committee of the Whole\". Partial names match." },
      date: { type: "string", description: `One day. ${DAY}.` },
      from: { type: "string", description: `First day of a range, inclusive. ${DAY}.` },
      to: { type: "string", description: `Last day of a range, inclusive. ${DAY}.` },
      after_time: { type: "string", description: "Only meetings starting at or after this time of day, HH:MM 24-hour, e.g. \"18:00\" for evening meetings." },
      before_time: { type: "string", description: "Only meetings starting at or before this time of day, HH:MM 24-hour." },
      when: { type: "string", enum: ["upcoming", "past", "all"], description: "Default: upcoming, or all when a date or range is given." },
      query: { type: "string", description: "Words in the title or body, e.g. \"budget\"." },
      limit: { type: "number", description: "How many to return, 1-50. Default 20." },
      offset: { type: "number", description: "Skip this many (for the next page)." },
    } },
    run(a, b) {
      const muni = str(a, "municipality", 100)?.toLowerCase(), body = str(a, "body", 100)?.toLowerCase(), q = str(a, "query", 100)?.toLowerCase();
      const date = dayArg(a, "date"), from = dayArg(a, "from"), to = dayArg(a, "to");
      const after = clockArg(a, "after_time"), before = clockArg(a, "before_time");
      const ranged = !!(date || from || to);
      const whenArg = str(a, "when", 10);
      if (whenArg && !["upcoming", "past", "all"].includes(whenArg)) throw new ToolError('when must be "upcoming", "past" or "all"');
      const when = (whenArg as "upcoming" | "past" | "all" | undefined) ?? (ranged ? "all" : "upcoming");
      const lo = date ? zonedTime(b.tz, date.y, date.m, date.d) : from ? zonedTime(b.tz, from.y, from.m, from.d) : undefined;
      const hi = date ? zonedTime(b.tz, date.y, date.m, date.d + 1) : to ? zonedTime(b.tz, to.y, to.m, to.d + 1) : undefined;
      if (lo && hi && hi <= lo) throw new ToolError("to is before from");
      const limit = num(a, "limit", 20, 1, 50), offset = num(a, "offset", 0, 0, 100_000);
      const now = b.now();
      const upcoming = (p: PublicMeeting) => Date.parse(p.start) >= now - 3 * 3_600_000 && !p.hasVideo && p.stage !== "failed" && p.stage !== "not_recorded";
      let list = b.meetings().filter((p) => {
        if (muni && !(p.source ?? "").toLowerCase().includes(muni)) return false;
        if (body && !(p.body ?? "").toLowerCase().includes(body)) return false;
        if (q && !p.title.toLowerCase().includes(q) && !(p.body ?? "").toLowerCase().includes(q)) return false;
        const t = Date.parse(p.start);
        if (lo && t < lo.getTime()) return false;
        if (hi && t >= hi.getTime()) return false;
        if (when === "upcoming" && !upcoming(p)) return false;
        if (when === "past" && upcoming(p)) return false;
        if (after !== undefined || before !== undefined) {
          const m = local(p.start, b.tz).minutes;
          if (after !== undefined && m < after) return false;
          if (before !== undefined && m > before) return false;
        }
        return true;
      });
      // Coming up: soonest first. Otherwise (past, or a range): the same way a calendar reads when a range was asked for, newest first for "past".
      list = list.sort((x, y) => when === "past" ? y.start.localeCompare(x.start) : x.start.localeCompare(y.start));
      return { timezone: b.tz, total: list.length, offset, meetings: list.slice(offset, offset + limit).map((p) => summary(p, b)),
        ...(list.length > offset + limit ? { nextOffset: offset + limit } : {}) };
    },
  },
  {
    name: "get_meeting", title: "Get a meeting",
    description: "Everything the public site shows about one meeting: when, status, the city's agenda and documents, how to join while it is live or upcoming, whether there is video and a transcript, how long it ran, and what changed (moved, cancelled, documents added).",
    inputSchema: { type: "object", additionalProperties: false, required: ["id"], properties: { id: { type: "string", description: "A meeting id from find_meetings." } } },
    run(a, b) {
      const id = str(a, "id", 200);
      if (!id) throw new ToolError("id is required");
      const e = b.meeting(id);
      if (!e) throw new ToolError(`no public meeting "${id}": use find_meetings for ids`);
      const p = e.p;
      return { ...summary(p, b), end: p.end, duration: p.duration, durationText: p.duration ? `${Math.floor(p.duration / 3600) ? `${Math.floor(p.duration / 3600)} h ` : ""}${Math.round((p.duration % 3600) / 60)} min` : null,
        live: p.live, agendaUrl: p.agendaUrl, meetingPageUrl: p.pageUrl, streamUrl: p.streamUrl,
        join: p.join, video: p.embed ? { provider: p.embed.provider, id: p.embed.id, note: "played from the video site; this server keeps only the transcript" } : p.hasVideo ? { playerUrl: b.url(`/embed/${encodeURIComponent(p.id)}`) } : null,
        documents: p.documents.map((d) => ({ title: d.title, type: d.type, url: d.url, storedCopy: d.copy ? b.url(d.copy) : null })),
        history: e.history.map((c) => ({ at: c.at, kind: c.kind, from: c.from, to: c.to, document: c.doc?.title ?? null })) };
    },
  },
  {
    name: "get_transcript", title: "Get a transcript",
    description: "The transcript of a recorded meeting as timestamped lines ([hh:mm:ss] Speaker: text), optionally just a stretch of it. Automatic: words and speaker labels can be wrong. Long meetings are returned in pieces: pass the nextFromSeconds of one result as from_seconds of the next.",
    inputSchema: { type: "object", additionalProperties: false, required: ["id"], properties: {
      id: { type: "string", description: "A meeting id from find_meetings." },
      from_seconds: { type: "number", description: "Start of the stretch, in seconds from the start of the recording. Default 0." },
      to_seconds: { type: "number", description: "End of the stretch. Default: the end." },
      max_chars: { type: "number", description: "Size of one piece, 500-30000 characters. Default 8000." },
    } },
    run(a, b) {
      const id = str(a, "id", 200);
      if (!id) throw new ToolError("id is required");
      const e = b.meeting(id);
      if (!e) throw new ToolError(`no public meeting "${id}": use find_meetings for ids`);
      const lines = b.transcript(e.p.id);
      if (!lines) throw new ToolError(e.p.hasVideo || e.p.stage === "live" ? "this meeting has no transcript yet" : "this meeting has no transcript (it was not recorded, or is still to come)");
      const from = num(a, "from_seconds", 0, 0, 1e7), to = num(a, "to_seconds", 1e7, 0, 1e7), max = num(a, "max_chars", 8000, 500, 30000);
      const out: string[] = [];
      let size = 0, next: number | null = null, last = from;
      for (const l of lines) {
        if (l.end < from || l.start >= to) continue;
        const text = `[${clock(l.start)}] ${l.speaker ? l.speaker + ": " : ""}${l.text.trim()}`;
        if (size + text.length > max && out.length) { next = l.start; break; }
        out.push(text); size += text.length + 1; last = l.end;
      }
      return { id: e.p.id, title: e.p.title, municipality: e.p.source, localDate: local(e.p.start, b.tz).date, note: "Made automatically: words and speaker labels can be wrong.",
        fromSeconds: from, toSeconds: Math.round(last), lines: out.length, text: out.join("\n"), ...(next !== null ? { nextFromSeconds: Math.floor(next) } : {}) };
    },
  },
  {
    name: "search_transcripts", title: "Search what was said",
    description: "Search the words spoken in recorded meetings, optionally for one municipality, body or date range. Returns passages with the meeting, the speaker and the second it was said, and a link that starts the video there. Words and \"quoted phrases\" both work; the last word matches as a prefix.",
    inputSchema: { type: "object", additionalProperties: false, required: ["query"], properties: {
      query: { type: "string", description: "Words or \"a phrase\" to look for." },
      municipality: { type: "string", description: "Municipality name as in list_municipalities." },
      body: { type: "string", description: "Committee or body name, exact (as in list_municipalities)." },
      from: { type: "string", description: `Earliest meeting day. ${DAY}.` },
      to: { type: "string", description: `Latest meeting day, inclusive. ${DAY}.` },
      limit: { type: "number", description: "1-20. Default 10." },
    } },
    run(a, b) {
      const q = str(a, "query", 200);
      if (!q) throw new ToolError("query is required");
      const from = dayArg(a, "from"), to = dayArg(a, "to");
      const r = b.search(q, { municipality: str(a, "municipality", 100), body: str(a, "body", 100), limit: num(a, "limit", 10, 1, 20),
        from: from ? zonedTime(b.tz, from.y, from.m, from.d) : undefined, to: to ? zonedTime(b.tz, to.y, to.m, to.d + 1) : undefined });
      return { query: q, total: r.total, hits: r.hits.map((h) => ({ meetingId: h.meetingId, title: h.title, municipality: h.municipality, localDate: local(h.start, b.tz).date, atSeconds: h.t, at: clock(h.t),
        speaker: h.speaker, text: h.text, url: b.url(`/m/${encodeURIComponent(h.meetingId)}?t=${h.t}`) })) };
    },
  },
];

const ok = (id: unknown, result: unknown) => ({ jsonrpc: "2.0", id, result });
const fail = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** Answer one JSON-RPC message; null for a notification (nothing to send back). */
export function mcpMessage(msg: unknown, b: McpBackend): unknown | null {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return fail(null, -32600, "invalid request");
  const m = msg as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
  if (m.jsonrpc !== "2.0" || typeof m.method !== "string") return fail(m.id, -32600, "invalid request");
  const isNote = m.id === undefined;
  const params = (m.params && typeof m.params === "object" ? m.params : {}) as Record<string, unknown>;
  switch (m.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return ok(m.id, { protocolVersion: MCP_VERSIONS.includes(asked) ? asked : MCP_VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: SERVER,
        instructions: `Public meeting recordings, documents and transcripts for the municipalities this server follows. Dates and times are local (${b.tz}). Start with list_municipalities, then find_meetings; get_meeting and get_transcript take an id from it.` });
    }
    case "ping": return ok(m.id, {});
    case "tools/list":
      return ok(m.id, { tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } })) });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === params.name);
      if (!tool) return fail(m.id, -32602, `unknown tool: ${String(params.name).slice(0, 60)}`);
      const args = (params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? params.arguments : {}) as Record<string, unknown>;
      const unknown = Object.keys(args).filter((k) => !(k in tool.inputSchema.properties));
      try {
        if (unknown.length) throw new ToolError(`unknown argument${unknown.length > 1 ? "s" : ""}: ${unknown.slice(0, 5).join(", ")}`);
        const out = tool.run(args, b);
        return ok(m.id, { content: [{ type: "text", text: JSON.stringify(out, null, 1) }], structuredContent: out, isError: false });
      } catch (e) {
        if (!(e instanceof ToolError)) throw e;
        return ok(m.id, { content: [{ type: "text", text: e.message }], isError: true });
      }
    }
    default:
      if (isNote || m.method.startsWith("notifications/")) return null;
      return fail(m.id, -32601, `method not found: ${m.method.slice(0, 60)}`);
  }
}

/** A request body (one message or a batch) to the response body, or null when there is nothing to say (notifications only). */
export function mcpHandle(body: unknown, b: McpBackend): unknown | null {
  if (Array.isArray(body)) {
    if (!body.length) return fail(null, -32600, "empty batch");
    const out = body.slice(0, 20).map((x) => mcpMessage(x, b)).filter((x) => x !== null);
    return out.length ? out : null;
  }
  return mcpMessage(body, b);
}
