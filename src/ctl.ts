/**
 * Local control of captures: `minutes ctl list|start|stop|restart`.
 *
 * The server listens on a Unix socket (mode 0600, inside the container), so
 * whoever can run a command in the container (kubectl exec) can start, stop
 * and restart captures without an admin session. Nothing is reachable from
 * the network: this is a separate listener, never the web port. Each change
 * is audited as actor "ctl".
 */
import http from "node:http";
import net from "node:net";
import { chmodSync, rmSync } from "node:fs";
import type { Scheduler, Job } from "./jobs.js";
import type { Audit } from "./audit.js";
import { BadRequest } from "./jobs.js";

const ACTIVE = ["scheduled", "queued", "running", "stopping"];

function view(j: Job): Record<string, unknown> {
  return { id: j.id, slug: j.slug, name: j.name, status: j.status, start: j.start, launchedAt: j.launchedAt ?? null, endedAt: j.endedAt ?? null, outcome: j.outcome ?? null };
}

/** The job a word names: an id, or a folder name (the newest job of it). */
function find(sched: Scheduler, ref: string): Job {
  const j = sched.get(ref) ?? sched.jobBySlug(ref);
  if (!j) throw new BadRequest(`no capture called ${ref}`, 404);
  return j;
}

export function ctlHandler(sched: Scheduler, audit: Audit): http.RequestListener {
  const actor = { id: null, label: "ctl" };
  const snap = (j: Job) => ({ slug: j.slug, start: j.start, name: j.name, status: j.status });
  return (req, res) => {
    const send = (code: number, body: unknown) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    let raw = "";
    req.on("data", (c) => { raw += c; if (raw.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const url = new URL(req.url ?? "/", "http://x");
        const ref = String((raw ? JSON.parse(raw) : {}).ref ?? "");
        if (req.method === "GET" && url.pathname === "/jobs") {
          const all = sched.list().sort((a, b) => b.start.localeCompare(a.start));
          return send(200, { jobs: all.filter((j) => ACTIVE.includes(j.status)).concat(all.filter((j) => !ACTIVE.includes(j.status)).slice(0, 10)).map(view) });
        }
        if (req.method !== "POST") return send(404, { error: "not found" });
        if (url.pathname === "/stop") {
          const prev = find(sched, ref);
          const before = snap(prev);   // `get` is the live job, which cancel changes
          const j = sched.cancel(prev.id);
          audit.record(actor, before.status === "running" ? "job.stop" : "job.cancel", { type: "job", id: j.id, label: j.slug }, before, snap(j));
          return send(200, { job: view(j) });
        }
        if (url.pathname === "/restart") {
          // Another attempt at the capture's meeting; a capture still active is stopped first.
          const prev = find(sched, ref);
          if (prev.status === "running" || prev.status === "stopping") return send(409, { error: `${prev.slug} is ${prev.status}; stop it, wait for it to finish, then restart` });
          const j = sched.retry(prev.id);
          audit.record(actor, "job.retry", { type: "job", id: j.id, label: j.slug }, null, { ...snap(j), previousAttempt: prev.slug });
          return send(200, { job: view(j) });
        }
        if (url.pathname === "/start") {
          // A meeting's folder name (its public id): schedule a capture of it now.
          const m = sched.meetings.bySlug(ref);
          if (!m) throw new BadRequest(`no meeting called ${ref}`, 404);
          const j = sched.scheduleMeeting(m.id);
          audit.record(actor, "job.create", { type: "job", id: j.id, label: j.slug }, null, snap(j));
          return send(200, { job: view(j) });
        }
        send(404, { error: "not found" });
      } catch (e) {
        if (e instanceof BadRequest) return send(e.status, { error: e.message });
        send(500, { error: (e as Error).message });
      }
    });
  };
}

export function listenCtl(sock: string, handler: http.RequestListener): Promise<net.Server> {
  rmSync(sock, { force: true });
  const server = http.createServer(handler);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(sock, () => { chmodSync(sock, 0o600); resolve(server); });
  });
}

/** One request to a running server's socket. */
export function ctlRequest(sock: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? "" : JSON.stringify(body);
    const r = http.request({ socketPath: sock, method, path, headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } }, (res) => {
      let t = "";
      res.on("data", (c) => (t += c));
      res.on("end", () => { try { resolve({ status: res.statusCode ?? 0, body: JSON.parse(t) }); } catch { resolve({ status: res.statusCode ?? 0, body: { error: t } }); } });
    });
    r.on("error", reject);
    r.end(data);
  });
}
