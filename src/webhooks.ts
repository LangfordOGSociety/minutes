/**
 * Outbound webhooks an admin registers (issue #111). When a meeting is
 * scheduled, a recording starts or ends, its parts are stitched into one
 * video, smaller copies start and finish, a transcript starts or is ready, or
 * speakers have been separated, minutes POSTs
 * JSON to each webhook that asked for that event.
 *
 * The body is public information: the meeting's title, time, page and embed
 * address (`/embed/<slug>?transcript=1`), and what the capture did. Never
 * the join link, its passcode, or an email.
 * Each request is signed (X-Minutes-Signature: t=<unix>,v1=<hex>) with
 * HMAC-SHA256 over "<unix>.<raw body>" and a secret shown once at creation.
 * Receivers should treat `id` as idempotent: a failed delivery is retried.
 *
 * The address is checked the same way as a feed (netguard.ts): https on a
 * public host, no credentials, and again at send time. A redirect is
 * refused rather than followed. The first look at transcripts and copies
 * already on disk is recorded and not sent, so deploying this does not
 * announce the archive.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { tx, type DB } from "./db.js";
import { checkUrl, type Lookup } from "./netguard.js";
import { logger } from "./util.js";

const log = logger("webhooks");

export const WEBHOOK_EVENTS = [
  "meeting.scheduled", "recording.started", "recording.ended",
  "stitch.started", "stitch.ended",
  "encoding.started", "encoding.ended",
  "transcription.started", "transcription.ended", "diarization.ended",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

const MAX_WEBHOOKS = 20;
const MAX_ATTEMPTS = 8;
const MAX_BODY = 100_000;

export class WebhookError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export interface WebhookView {
  id: string;
  label: string;
  url: string;
  events: WebhookEvent[];
  enabled: boolean;
  createdAt: string;
  lastDelivery: { event: string; status: number | null; error: string | null; attempts: number; pending: boolean; at: string } | null;
}

interface HookRow { id: string; label: string; url: string; secret: string; events: string; enabled: number; created_at: string }
interface DelivRow {
  id: string; webhook_id: string; event: string; event_key: string; body: string;
  attempts: number; status: number | null; error: string | null; next_at: string | null; created_at: string;
  url: string; secret: string; enabled: number;
}

type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;
export type DeliveryResult = "ok" | "retry" | "dropped";

const nowIso = (d = new Date()) => d.toISOString();
const delayMs = (attempts: number) => Math.min(3_600_000, 15_000 * 2 ** Math.max(0, attempts - 1));

function parseLabel(v: unknown): string {
  if (typeof v !== "string") throw new WebhookError("a name is required");
  const s = v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80);
  if (!s) throw new WebhookError("a name is required");
  return s;
}

function parseEvents(v: unknown): WebhookEvent[] {
  if (!Array.isArray(v) || !v.length) throw new WebhookError("pick at least one event");
  const out: WebhookEvent[] = [];
  for (const e of v) {
    if (typeof e !== "string" || !(WEBHOOK_EVENTS as readonly string[]).includes(e)) throw new WebhookError(`unknown event: ${typeof e === "string" ? e.slice(0, 40) : "not a name"}`);
    if (!out.includes(e as WebhookEvent)) out.push(e as WebhookEvent);
  }
  return out;
}

/** https, no username or password, and a public address (http only while tests allow private hosts). */
export async function checkWebhookUrl(url: string, lookup?: Lookup): Promise<string> {
  let u: URL;
  try { u = new URL(url.trim()); } catch { throw new WebhookError("that address isn't a URL"); }
  const testHttp = process.env.MINUTES_ALLOW_PRIVATE_HOSTS === "1";
  if (u.protocol !== "https:" && !(testHttp && u.protocol === "http:")) throw new WebhookError("the address must be https");
  if (u.username || u.password) throw new WebhookError("the address must not include a username or password");
  if (u.toString().length > 2000) throw new WebhookError("that address is too long");
  if (!(await checkUrl(u, lookup))) throw new WebhookError("that address is not a public web server");
  return u.toString();
}

export class Webhooks {
  private mem = new Set<string>();
  private pumping = false;

  constructor(private db: DB, private o: { fetchImpl?: FetchImpl; lookup?: Lookup; onDelivery?: (event: string, result: DeliveryResult) => void } = {}) {}

  /** True once this event key was handled (sent, or noted so it is not sent later). */
  seen(key: string): boolean {
    if (this.mem.has(key)) return true;
    const row = this.db.prepare("SELECT 1 FROM webhook_seen WHERE key = ?").get(key);
    if (row) this.mem.add(key);
    return !!row;
  }

  /** Remember a key without sending. Used for the archive already on disk, and for a finished transcript that had no speaker separation. */
  mark(key: string): void {
    if (this.mem.has(key)) return;
    this.db.prepare("INSERT OR IGNORE INTO webhook_seen (key, at) VALUES (?, ?)").run(key, nowIso());
    this.mem.add(key);
  }

  counts(): { enabled: number; disabled: number } {
    const rows = this.db.prepare("SELECT enabled, COUNT(*) AS n FROM webhooks GROUP BY enabled").all() as { enabled: number; n: number }[];
    let enabled = 0, disabled = 0;
    for (const r of rows) { if (r.enabled) enabled = r.n; else disabled = r.n; }
    return { enabled, disabled };
  }

  list(): WebhookView[] {
    return (this.db.prepare("SELECT id, label, url, events, enabled, created_at FROM webhooks ORDER BY created_at, id").all() as Omit<HookRow, "secret">[])
      .map((r) => this.view(r));
  }

  get(id: string): WebhookView | undefined {
    const r = this.db.prepare("SELECT id, label, url, events, enabled, created_at FROM webhooks WHERE id = ?").get(id) as Omit<HookRow, "secret"> | undefined;
    return r && this.view(r);
  }

  async create(input: { label?: unknown; url?: unknown; events?: unknown }): Promise<{ webhook: WebhookView; secret: string }> {
    const n = (this.db.prepare("SELECT COUNT(*) AS n FROM webhooks").get() as { n: number }).n;
    if (n >= MAX_WEBHOOKS) throw new WebhookError(`the limit is ${MAX_WEBHOOKS} webhooks`);
    const label = parseLabel(input.label);
    const url = await checkWebhookUrl(String(input.url ?? ""), this.o.lookup);
    const events = parseEvents(input.events);
    const secret = randomBytes(32).toString("base64url");
    const row: HookRow = { id: randomUUID(), label, url, secret, events: JSON.stringify(events), enabled: 1, created_at: nowIso() };
    this.db.prepare("INSERT INTO webhooks (id, label, url, secret, events, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(row.id, row.label, row.url, row.secret, row.events, row.enabled, row.created_at);
    return { webhook: this.view(row), secret };
  }

  async update(id: string, input: { label?: unknown; url?: unknown; events?: unknown; enabled?: unknown; rotateSecret?: unknown }):
      Promise<{ webhook: WebhookView; secret?: string }> {
    const cur = this.row(id);
    const label = input.label === undefined ? cur.label : parseLabel(input.label);
    const url = input.url === undefined || (typeof input.url === "string" && input.url.trim() === "") ? cur.url : await checkWebhookUrl(input.url as string, this.o.lookup);
    const events = input.events === undefined ? cur.events : JSON.stringify(parseEvents(input.events));
    if (input.enabled !== undefined && typeof input.enabled !== "boolean") throw new WebhookError("enabled must be true or false");
    const enabled = typeof input.enabled === "boolean" ? (input.enabled ? 1 : 0) : cur.enabled;
    const secret = input.rotateSecret === true ? randomBytes(32).toString("base64url") : cur.secret;
    if (input.rotateSecret !== undefined && input.rotateSecret !== true && input.rotateSecret !== false) throw new WebhookError("rotateSecret must be true or false");
    this.db.prepare("UPDATE webhooks SET label = ?, url = ?, secret = ?, events = ?, enabled = ? WHERE id = ?")
      .run(label, url, secret, events, enabled, id);
    const webhook = this.get(id)!;
    return input.rotateSecret === true ? { webhook, secret } : { webhook };
  }

  remove(id: string): WebhookView {
    const v = this.get(id);
    if (!v) throw new WebhookError("no such webhook", 404);
    this.db.prepare("DELETE FROM webhooks WHERE id = ?").run(id);
    return v;
  }

  deliveries(id: string, limit = 20): { id: string; event: string; status: number | null; error: string | null; attempts: number; pending: boolean; at: string }[] {
    if (!this.get(id)) throw new WebhookError("no such webhook", 404);
    const n = Math.min(Math.max(limit, 1), 50);
    const rows = this.db.prepare(`SELECT id, event, status, error, attempts, next_at, created_at FROM webhook_deliveries
      WHERE webhook_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ${n}`).all(id) as { id: string; event: string; status: number | null; error: string | null; attempts: number; next_at: string | null; created_at: string }[];
    return rows.map((r) => ({ id: r.id, event: r.event, status: r.status, error: r.error, attempts: r.attempts, pending: r.next_at !== null, at: r.created_at }));
  }

  /** Queue `webhook.test` for one webhook, whether or not it subscribes to anything. */
  test(id: string): void {
    const w = this.row(id);
    if (!w.enabled) throw new WebhookError("this webhook is off");
    this.enqueue(w, "webhook.test", `test:${randomUUID()}`, JSON.stringify({ test: true }), nowIso());
  }

  /**
   * Queue this event for every enabled webhook that subscribes to it.
   * The same key is handled once. `hold` records the key and sends nothing
   * (the transcripts and copies that were already there at startup).
   * Must not throw: a listener failure stays here.
   */
  emit(event: WebhookEvent, key: string, data: unknown, hold = false): void {
    try {
      if (this.mem.has(key)) return;
      const body = JSON.stringify(data ?? {});
      if (body.length > MAX_BODY) { log.warn(`${event} is too large to send (${body.length} bytes)`); this.mark(key); return; }
      const now = nowIso();
      tx(this.db, () => {
        const ins = this.db.prepare("INSERT OR IGNORE INTO webhook_seen (key, at) VALUES (?, ?)").run(key, now);
        if (!Number(ins.changes) || hold) return;
        for (const w of this.subscribers(event)) this.enqueue(w, event, key, body, now);
      });
      this.mem.add(key);
    } catch (e) { log.warn(`webhook ${event} failed`, e); }
  }

  /** Send deliveries that are due. One batch, claimed so two passes don't both send. */
  async pump(now = new Date()): Promise<number> {
    if (this.pumping) return 0;
    this.pumping = true;
    let sent = 0;
    try {
      const due = nowIso(now);
      const rows = this.db.prepare(`SELECT d.id, d.webhook_id, d.event, d.event_key, d.body, d.attempts, d.status, d.error, d.next_at, d.created_at,
          w.url, w.secret, w.enabled
        FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id
        WHERE d.next_at IS NOT NULL AND d.next_at <= ? AND w.enabled = 1
        ORDER BY d.next_at LIMIT 20`).all(due) as unknown as DelivRow[];
      for (const row of rows) {
        const claimUntil = nowIso(new Date(now.getTime() + 60_000));
        const claim = this.db.prepare("UPDATE webhook_deliveries SET next_at = ?, attempts = attempts + 1 WHERE id = ? AND next_at IS NOT NULL AND next_at <= ?")
          .run(claimUntil, row.id, due);
        if (!Number(claim.changes)) continue;
        const attempts = row.attempts + 1;
        const raw = `{"id":${JSON.stringify(row.id)},"event":${JSON.stringify(row.event)},"at":${JSON.stringify(row.created_at)},"data":${row.body}}`;
        const result = await this.post(row.url, row.secret, raw, row.event, row.id);
        const host = safeHost(row.url);
        if (result.ok) {
          this.db.prepare("UPDATE webhook_deliveries SET status = ?, error = NULL, next_at = NULL WHERE id = ?").run(result.status, row.id);
          this.o.onDelivery?.(row.event, "ok");
          log.info(`${row.event} delivered to ${host} (${result.status})`);
          sent++;
        } else {
          const stop = !result.retry || attempts >= MAX_ATTEMPTS;
          const next = stop ? null : nowIso(new Date(now.getTime() + delayMs(attempts)));
          this.db.prepare("UPDATE webhook_deliveries SET status = ?, error = ?, next_at = ? WHERE id = ?").run(result.status, result.error, next, row.id);
          this.o.onDelivery?.(row.event, stop ? "dropped" : "retry");
          log.warn(stop
            ? `${row.event} to ${host} gave up after ${attempts}: ${result.error}`
            : `${row.event} to ${host} failed, attempt ${attempts}, retrying: ${result.error}`);
        }
      }
    } catch (e) { log.warn("sending webhooks failed", e); }
    finally { this.pumping = false; }
    return sent;
  }

  private row(id: string): HookRow {
    const r = this.db.prepare("SELECT * FROM webhooks WHERE id = ?").get(id) as HookRow | undefined;
    if (!r) throw new WebhookError("no such webhook", 404);
    return r;
  }

  private view(r: Omit<HookRow, "secret">): WebhookView {
    const last = this.db.prepare(`SELECT event, status, error, attempts, next_at, created_at FROM webhook_deliveries
      WHERE webhook_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(r.id) as { event: string; status: number | null; error: string | null; attempts: number; next_at: string | null; created_at: string } | undefined;
    let events: WebhookEvent[] = [];
    try { events = JSON.parse(r.events) as WebhookEvent[]; } catch { /* stored by us */ }
    return {
      id: r.id, label: r.label, url: r.url, events, enabled: !!r.enabled, createdAt: r.created_at,
      lastDelivery: last ? { event: last.event, status: last.status, error: last.error, attempts: last.attempts, pending: last.next_at !== null, at: last.created_at } : null,
    };
  }

  private subscribers(event: string): HookRow[] {
    return (this.db.prepare("SELECT * FROM webhooks WHERE enabled = 1").all() as unknown as HookRow[]).filter((w) => {
      try { return (JSON.parse(w.events) as string[]).includes(event); } catch { return false; }
    });
  }

  private enqueue(w: HookRow, event: string, key: string, body: string, now: string): void {
    const id = randomUUID();
    this.db.prepare(`INSERT INTO webhook_deliveries (id, webhook_id, event, event_key, body, attempts, next_at, created_at)
      VALUES (?, ?, ?, ?, ?, 0, ?, ?)`).run(id, w.id, event, key, body, now, now);
    this.db.prepare(`DELETE FROM webhook_deliveries WHERE webhook_id = ? AND rowid NOT IN (
      SELECT rowid FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 100)`).run(w.id, w.id);
  }

  private async post(url: string, secret: string, raw: string, event: string, id: string): Promise<{ status: number | null; error: string | null; ok: boolean; retry: boolean }> {
    const t = Math.floor(Date.now() / 1000);
    const sig = createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
    try {
      if (!(await checkUrl(url, this.o.lookup))) return { status: null, error: "refusing: not a public address", ok: false, retry: true };
      const r = await (this.o.fetchImpl ?? fetch)(url, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000), body: raw,
        headers: {
          "content-type": "application/json", "user-agent": "minutes-webhooks/1",
          "x-minutes-event": event, "x-minutes-delivery": id, "x-minutes-signature": `t=${t},v1=${sig}`,
        },
      });
      await r.body?.cancel().catch(() => {});
      if (r.status >= 200 && r.status < 300) return { status: r.status, error: null, ok: true, retry: false };
      if (r.status >= 300 && r.status < 400) return { status: r.status, error: `redirected (${r.status})`, ok: false, retry: false };
      const retry = r.status === 408 || r.status === 429 || r.status >= 500;
      return { status: r.status, error: `HTTP ${r.status}`, ok: false, retry };
    } catch (e) {
      return { status: null, error: String((e as Error).message ?? e).slice(0, 200), ok: false, retry: true };
    }
  }
}

function safeHost(url: string): string {
  try { return new URL(url).host; } catch { return "the webhook"; }
}
