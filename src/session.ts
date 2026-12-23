/**
 * Keeps the saved Zoom login (auth/zoom-auth.json) alive and says when it
 * isn't, so an expired login is a warning hours ahead instead of a missed
 * meeting.
 *
 * A check opens https://zoom.us/profile with the saved session in the same
 * headed Chromium the captures use (on the server's own Xvfb display, never a
 * capture's). Signed in: the refreshed cookies are written back. Sent to the
 * sign-in page: "expired", and the file is left alone. It never types a
 * password: re-signing in stays `minutes login`, done by a human.
 *
 * When: once a day, once in the PREFLIGHT window before each scheduled
 * capture launches, again soon after a failed check (network errors), and
 * right after the auth file changes following a failed check (a fresh
 * `minutes login`). Never while a capture is running.
 */
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import type { Job } from "./jobs.js";
import { platformFor } from "./platforms/registry.js";
import { saveStorageState } from "./login.js";
import { zoomLogin, type LoginKind } from "./logins.js";
import { TIMEOUT, logger, notify, withTimeout } from "./util.js";

const log = logger("session");

export type LoginState = "ok" | "expired" | "missing" | "error";

export interface CheckResult { state: LoginState; detail: string }

export interface SessionStatus {
  state: LoginState | "unchecked";
  detail: string;
  checkedAt: string | null;
  lastOkAt: string | null;
  reason: string | null;   // what triggered the last check
  checking: boolean;
}

/**
 * Where the page settles. A signed-in Teams is NOT there at the first quiet moment: Teams v2 bounces through
 * login.microsoftonline.com/.../authorize several times (5 on 2026-12-23, after none to speak of on 12-21/22) and comes back to
 * teams.microsoft.com/v2/ by itself, so a check that read the URL at networkidle called a good sign-in "expired". Keep looking
 * until it is on a signed-in page or `maxMs` has passed; a signed-out browser stays on the sign-in page and still ends expired.
 */
export async function settledUrl(url: () => string, kind: LoginKind, o: { maxMs?: number; stepMs?: number; wait?: (ms: number) => Promise<void>; now?: () => number } = {}): Promise<string> {
  const now = o.now ?? Date.now, wait = o.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const end = now() + (o.maxMs ?? 30_000);
  let u = url();
  while (!kind.signedIn(u) && now() < end) { await wait(o.stepMs ?? 1_000); u = url(); }
  return u;
}

/** One check. Exported for `minutes check-login`. */
export async function checkLogin(authFile: string, kind: LoginKind = zoomLogin): Promise<CheckResult> {
  const flag = kind.id === "zoom" ? "" : ` --platform ${kind.id}`;
  if (!existsSync(authFile)) return { state: "missing", detail: `no saved ${kind.label} login at ${authFile}: run minutes login${flag}` };
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({
      // Headed on the server's display, like a capture; headless only when
      // there's no display (running outside the image).
      headless: !process.env.DISPLAY,
      args: ["--no-first-run", "--disable-dev-shm-usage", "--window-size=1280,800"],
    });
    const ctx = await browser.newContext({ storageState: authFile, viewport: null });
    const page = await ctx.newPage();
    await page.goto(kind.checkUrl, { waitUntil: "domcontentloaded", timeout: 45_000 });
    // The redirect to sign-in can be client-side.
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    const at = await settledUrl(() => page.url(), kind);
    const u = new URL(at);
    if (!kind.signedIn(at)) {
      return { state: "expired", detail: `${kind.label} sent the saved login to ${u.host}${u.pathname}: run minutes login${flag}` };
    }
    const st = await withTimeout(ctx.storageState(), 10_000);
    if (st === TIMEOUT) return { state: "ok", detail: "signed in (couldn't read refreshed cookies to save them)" };
    saveStorageState(authFile, st);
    return { state: "ok", detail: "signed in; refreshed session saved" };
  } catch (e) {
    return { state: "error", detail: `check failed: ${String(e).split("\n")[0].slice(0, 200)}` };
  } finally {
    await browser?.close().catch(() => {});
  }
}

export interface KeeperOpts {
  auth: string | null;
  out: string;
  leadMs: number;          // captures launch this long before their start
  refreshMs: number;       // routine check interval (default 24h)
  preflightMs: number;     // check this long before a capture launches (default 2h)
  notifyUrl: string | null; // POST text/plain on trouble (ntfy-style), optional
  /** Which sign-in this keeper looks after (default Zoom). Its state is in <out>/session.json (Zoom) or session-<id>.json. */
  kind?: LoginKind;
  /** How a check is done (default: a real browser, checkLogin). Tests inject a fake. */
  checker?: (authFile: string, kind: LoginKind) => Promise<CheckResult>;
}

const RETRY_ERROR_MS = 30 * 60_000;
const TICK_MS = 60_000;

export class SessionKeeper {
  private status: SessionStatus = { state: "unchecked", detail: "not checked yet", checkedAt: null, lastOkAt: null, reason: null, checking: false };
  private file: string;
  readonly kind: LoginKind;
  private running: Promise<SessionStatus> | null = null;
  private preflighted = new Set<string>();
  private timer?: NodeJS.Timeout;
  private ticking = false;

  constructor(private o: KeeperOpts, private jobs: () => Job[]) {
    this.kind = o.kind ?? zoomLogin;
    this.file = path.join(o.out, this.kind.id === "zoom" ? "session.json" : `session-${this.kind.id}.json`);
    try {
      const s = JSON.parse(readFileSync(this.file, "utf8"));
      this.status = { ...this.status, ...s, checking: false };
    } catch { /* first run */ }
  }

  start(): void {
    if (!this.o.auth) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  stop(): void { if (this.timer) clearInterval(this.timer); }

  get(): SessionStatus { return { ...this.status }; }

  private captureRunning(): boolean {
    return this.jobs().some((j) => j.status === "running" || j.status === "stopping");
  }

  /** Run a check now (deduplicated). Refused while a capture is running. */
  check(reason: string): Promise<SessionStatus> {
    if (this.running) return this.running;
    if (!this.o.auth) {
      return Promise.resolve(this.record({ state: "missing", detail: "server started without --auth" }, reason));
    }
    if (this.captureRunning()) return Promise.resolve(this.get());
    this.status.checking = true;
    log.info(`checking ${this.kind.label} login (${reason})`);
    this.running = (this.o.checker ?? checkLogin)(this.o.auth, this.kind)
      .then((r) => this.record(r, reason))
      .finally(() => { this.running = null; this.status.checking = false; });
    return this.running;
  }

  /** A check that started after now: waits out one already running (it may have read the file before it was replaced). */
  async checkFresh(reason: string): Promise<SessionStatus> {
    if (this.running) await this.running.catch(() => {});
    return this.check(reason);
  }

  private record(r: CheckResult, reason: string): SessionStatus {
    const before = this.status.state;
    const now = new Date().toISOString();
    this.status = { ...this.status, state: r.state, detail: r.detail, checkedAt: now, reason, checking: false };
    if (r.state === "ok") this.status.lastOkAt = now;
    (r.state === "ok" ? log.info : log.warn)(`${this.kind.label} login ${r.state}: ${r.detail}`);
    try {
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.status, null, 2));
      renameSync(tmp, this.file);
    } catch (e) { log.warn("couldn't save session.json", e); }
    if (r.state !== before) {
      const flag = this.kind.id === "zoom" ? "" : ` --platform ${this.kind.id}`;
      // An optional sign-in (Teams) that isn't there is normal; one that was good and now isn't is worth a message.
      const worth = !this.kind.optional || before === "ok";
      if ((r.state === "expired" || r.state === "missing") && worth) void this.notify(`${this.kind.label} login ${r.state}. Run minutes login${flag} before the next capture.`);
      else if (r.state === "ok" && before !== "unchecked") void this.notify(`${this.kind.label} login OK again.`);
    }
    return this.get();
  }

  private notify(text: string): Promise<void> { return notify(this.o.notifyUrl, text); }

  /** Only captures on the platform that uses this sign-in need it kept alive. */
  private loginJobs(): Job[] {
    return this.jobs().filter((j) => platformFor(j.link)?.loginId === this.kind.id);
  }

  private async tick(): Promise<void> {
    if (this.ticking || this.running || this.captureRunning()) return;
    // Nothing uses the login: nothing to keep alive, unless it is one we keep warm and there is a saved file to keep.
    if (!this.loginJobs().length && !(this.kind.keepWarm && this.o.auth && existsSync(this.o.auth))) return;
    this.ticking = true;
    try {
      const now = Date.now();
      const last = this.status.checkedAt ? Date.parse(this.status.checkedAt) : 0;
      const ok = this.status.state === "ok";

      // Before each scheduled capture: one check when it enters the window.
      for (const j of this.loginJobs()) {
        if (j.status !== "scheduled") continue;
        const launchAt = Date.parse(j.start) - this.o.leadMs;
        const key = `${j.id}@${j.start}`;
        if (now < launchAt - this.o.preflightMs || now >= launchAt || this.preflighted.has(key)) continue;
        this.preflighted.add(key);
        const s = ok && now - last < 10 * 60_000 ? this.status : await this.check(`before ${j.slug}`);
        if (s.state !== "ok") {
          if (!this.kind.optional) await this.notify(`${this.kind.label} login ${s.state} and ${j.slug} launches at ${new Date(launchAt).toISOString()}. ${s.detail}`);
        }
        return;
      }

      // Re-signed in after a failure: check the new file straight away.
      if (!ok && last && this.o.auth && existsSync(this.o.auth) && statSync(this.o.auth).mtimeMs > last) {
        await this.check("login file changed");
        return;
      }
      const due = this.status.state === "error" ? RETRY_ERROR_MS : this.o.refreshMs;
      if (now - last >= due) await this.check(last ? "daily refresh" : "first check");
    } catch (e) {
      log.warn("session tick failed", e);
    } finally {
      this.ticking = false;
    }
  }
}
