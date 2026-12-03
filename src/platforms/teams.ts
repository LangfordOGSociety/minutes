/**
 * Microsoft Teams web client, joined anonymously as a guest.
 *
 * Same shape as Zoom (zoom.ts): the page agent runs in every frame, classifies the screen and
 * wakes the runner; the session joins with the bot's name, never sends audio or video (mediaGuard is
 * the first init script, no camera permission, the default PulseAudio source is silent) and the
 * runner records the display.
 *
 * Only the guest prejoin page and the lobby wording have been seen live (2026-12-02, a Saanich meeting, from a Mac). Every other entry in MARKERS is a best guess from how Teams' web client
 * is built (data-tid attributes, lobby wording); the first real meeting is the test. Run it on one
 * you can lose with CAPTURE_DEBUG=1, then turn each guess into a verified marker (and a classifier
 * case in test/teams.test.ts from the saved HTML).
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright";
import { saveStorageState } from "../login.js";
import { TIMEOUT, logger, withTimeout } from "../util.js";
import { mediaGuard } from "./guard.js";
import { State, type CaptureSession, type Platform, type SessionOpts } from "./types.js";
import { pageAgent } from "./zoom.js";

const log = logger("teams");

const PRIORITY: Record<string, number> = {
  loading: 0, prejoin: 1, waiting: 2, in_meeting: 3, reconnecting: 4, ended: 5, blocked: 6, invalid: 6,
};

// --- markers: ALL BEST GUESSES, NOT SEEN LIVE ---------------------------------
export const MARKERS = {
  // "You've left the meeting", "The meeting has ended", "You were removed from the meeting".
  ended: String.raw`meeting (has )?ended|(you.ve|you have) left the meeting|(you were|you.ve been) removed from the meeting|the organizer ended`,
  // The lobby, seen live 2026-12-02 (Saanich ADP, guest join): "Hi, Recorder test. Someone will let you in shortly."; 2026-12-03, same meeting after it was over: "Hi, Recorder. Someone will let you in when the meeting starts." Others are guesses.
  waiting: String.raw`will let you in (shortly|when the meeting starts)|should let you in soon|let (the )?people in the meeting know|waiting for (someone|the organi[sz]er)|when the meeting starts, we.ll let you in|meeting hasn.t started`,
  reconnect: String.raw`reconnecting|trying to reconnect|you.re offline|connection (lost|was lost)|having trouble connecting`,
  // An org that doesn't allow guests: "Sign in to join", "Anonymous users can't join this meeting".
  blocked: String.raw`anonymous users can.t join|can.t join (this meeting )?anonymously|sign in to join|only people (in|with) .{0,40}can join|not allowed to join`,
  blockedPath: String.raw`^/(login|signin)`,
  invalid: String.raw`couldn.t find (that|this|the) meeting|meeting (link )?(isn.t|is not) valid|meeting (doesn.t|does not) exist|link (isn.t|is not) valid`,
  // The call controls, present once we're in: the Leave button.
  inMeeting: ["#hangup-button", "[data-tid='hangup-main-btn']", "button[aria-label*='Leave' i]"],
  // Teams marks the speaker on a tile; not known. Left empty: no names, the transcript is diarized by voice.
  captions: [] as string[],
  showCaptions: "",
  activeSpeaker: [] as string[],
  recordingNotice: String.raw`recording has started|this meeting is being recorded`,
  recordingNoticeOk: String.raw`^\s*(got it|ok|okay|dismiss|close)\s*$`,
  recordingNoticeNever: String.raw`leave|end|decline`,
  // Seen live 2026-12-02: the guest prejoin page (title "Microsoft Teams meeting", or the meeting's name) has
  // [data-tid=prejoin-display-name-input] and [data-tid=prejoin-join-button] ("Join now", disabled until the name is valid).
  // Teams refuses ( ) and other symbols in the name: see teamsName().
  name: ["[data-tid='prejoin-display-name-input']", "input[placeholder*='name' i]"],
  // Seen live 2026-12-03, signed in with a personal account on teams.live.com: no name box ("Meeting with <your name>", the account shown),
  // just [data-tid=prejoin-join-button] "Join now" (enabled) next to [data-tid=prejoin-cancel-button].
  prejoin: ["[data-tid='prejoin-join-button']"],
  email: [] as string[],
  passcode: [] as string[],
  overlays: ["[role='dialog']", "[role='alertdialog']", "[aria-modal='true']", "[role='alert']"],
  // Keep Teams' own chrome out of the picture (best guesses; made transparent, never removed, so the
  // classifier still finds the Leave button).
  hideCss: `
    [data-tid='calling-controls'], [data-tid='call-control-bar'], [role='toolbar'],
    [data-tid='toast-container'], [data-tid='app-bar-wrapper']
      { opacity: 0 !important; }`,
};
const CONTINUE_IN_BROWSER = /continue on this browser|join on the web instead|use the web app instead/i;
const JOIN_BUTTON = /^\s*join( now)?\s*$/i;
const CONTINUE_WITHOUT_MEDIA = /continue without audio or video/i;
// ---------------------------------------------------------------------------------

type Parsed = { kind: "meetup"; rest: string; host: string } | { kind: "meet"; id: string; host: string; pass: string | null };

function parse(link: string): Parsed | null {
  let u: URL;
  try { u = new URL(link.trim()); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (host !== "teams.microsoft.com" && host !== "teams.live.com") return null;
  const mj = /^\/l\/meetup-join\/(.+)$/.exec(u.pathname);
  if (mj && host === "teams.microsoft.com") return { kind: "meetup", rest: mj[1] + u.search, host };
  const m = /^\/meet\/(\d{9,15})\/?$/.exec(u.pathname);
  if (m) return { kind: "meet", id: m[1], host, pass: u.searchParams.get("p") };
  return null;
}

/** The web client's address for an invite: the app itself with meetingjoin set, which skips the "open the app" launcher page. */
export function webClientUrl(link: string): string {
  const p = parse(link);
  if (!p) return link;
  if (p.kind === "meetup") return `https://teams.microsoft.com/v2/?meetingjoin=true#/l/meetup-join/${p.rest}`;
  return `https://${p.host}/v2/?meetingjoin=true#/meet/${p.id}` + (p.pass ? `?p=${encodeURIComponent(p.pass)}&anon=true` : "?anon=true");
}

/** Teams accepts guest names of letters, numbers, spaces and - ' . _ @ only ("Recorder (Eric)" keeps Join disabled; seen live 2026-12-02). */
export function teamsName(name: string): string {
  const n = name.replace(/[^\p{L}\p{N} '._@-]+/gu, " ").replace(/\s+/g, " ").trim();
  return n || "Recorder";
}

export class TeamsSession implements CaptureSession {
  readonly url: string;
  private browser?: Browser;
  private page?: Page;
  private ctx?: BrowserContext;
  private dead = false;
  private lastClick = 0;
  needsEmail = false;
  fatal: string | null = null;
  onChange: (state: string) => void = () => {};
  onSpeaker: (name: string) => void = () => {};
  onCaption: (text: string) => void = () => {};

  private displayName: string;
  private joined = false;
  constructor(link: string, displayName: string, private width: number, private height: number, private authFile: string | null = null) {
    this.displayName = teamsName(displayName);
    this.url = webClientUrl(link);
  }

  private markDead(why: string): void {
    if (this.dead) return;
    this.dead = true;
    log.warn(`browser gone: ${why}`);
    this.onChange("dead");
  }

  async open(): Promise<void> {
    this.browser = await chromium.launch({
      headless: false,
      args: ["--kiosk", "--window-position=0,0", `--window-size=${this.width},${this.height}`,
        "--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream",
        "--disable-dev-shm-usage", "--no-first-run", "--disable-infobars"],
    });
    this.browser.on("disconnected", () => this.markDead("disconnected"));
    // A saved sign-in (logins.ts, optional) joins as that account; without one, as a guest.
    const signedIn = !!this.authFile && existsSync(this.authFile);
    const ctx: BrowserContext = await this.browser.newContext({ viewport: null, ...(signedIn ? { storageState: this.authFile! } : {}) });
    this.ctx = ctx;
    if (signedIn) log.info(`using the saved sign-in from ${this.authFile}`);
    // Microphone only (the container's default source is silent and mediaGuard disables every track); never the camera.
    for (const origin of ["https://teams.microsoft.com", "https://teams.live.com"]) {
      await ctx.grantPermissions(["microphone"], { origin }).catch(() => undefined);
    }
    await ctx.exposeBinding("__ccCaption", (_s, t: string) => this.onCaption(String(t ?? "").slice(0, 2000)));
    await ctx.exposeBinding("__ccSpeaker", (_s, n: string) => this.onSpeaker(String(n ?? "").slice(0, 80)));
    await ctx.exposeBinding("__ccSignal", (_s, s: string) => { log.debug(`agent signal: ${s}`); this.onChange(s); });
    await ctx.addInitScript(mediaGuard);   // first, always
    await ctx.addInitScript(pageAgent, MARKERS);
    this.page = await ctx.newPage();
    await this.hideBrowserUi(this.page);
    this.page.on("crash", () => this.markDead("renderer crashed"));
    this.page.on("close", () => this.markDead("page closed"));
    log.info(`opening ${this.url.slice(0, 60)}...`);
    await this.page.goto(this.url, { waitUntil: "domcontentloaded", timeout: 60_000 });
  }

  async close(): Promise<void> {
    // Microsoft rotates its cookies: after a meeting we got into, keep the refreshed ones so the sign-in stays good.
    if (this.authFile && existsSync(this.authFile) && this.ctx && this.joined && !this.dead) {
      try {
        const st = await withTimeout(this.ctx.storageState(), 5_000);
        if (st !== TIMEOUT) saveStorageState(this.authFile, st);
      } catch (e) { log.warn("couldn't refresh the saved sign-in", e); }
    }
    try { await withTimeout(this.browser?.close() ?? Promise.resolve(), 15_000); } catch { /* already gone */ }
  }

  /** The address bar shows the join link: move the window up so it's off the recorded screen (as zoom.ts). */
  private async hideBrowserUi(page: Page): Promise<void> {
    try {
      const ui = await page.evaluate(() => window.outerHeight - window.innerHeight);
      if (ui <= 0) return;
      const cdp = await page.context().newCDPSession(page);
      const { windowId } = await cdp.send("Browser.getWindowForTarget");
      await cdp.send("Browser.setWindowBounds", { windowId, bounds: { left: 0, top: -ui, width: this.width, height: this.height + ui } });
      await cdp.detach();
    } catch (e) {
      this.fatal = "couldn't hide the browser UI; refusing to record because the address bar would be in the picture";
      log.warn(this.fatal, e);
      throw new Error(this.fatal);
    }
  }

  async dump(dir: string, label: string): Promise<void> {
    const page = this.page;
    if (!page || this.dead) return;
    try {
      mkdirSync(dir, { recursive: true });
      const base = path.join(dir, label);
      await withTimeout(page.screenshot({ path: `${base}.png` }), 10_000);
      const parts: string[] = [];
      for (const f of page.frames()) {
        const r = await withTimeout(f.evaluate(() => ({ state: (window as any).__ccClassify?.() ?? "?", html: document.documentElement?.outerHTML ?? "" })), 5_000).catch(() => null);
        if (r === null || r === TIMEOUT) continue;
        parts.push(`<!-- frame classify=${r.state} -->\n${r.html}`);
      }
      writeFileSync(`${base}.html`, parts.join("\n\n"));
    } catch (e) { log.debug(`dump ${label} failed`, e); }
  }

  async state(): Promise<State> {
    if (this.dead) return State.DEAD;
    if (!this.page) return State.LOADING;
    const answers = await withTimeout(
      Promise.all(this.page.frames().map((f) => f.evaluate(() => (window as any).__ccClassify?.() ?? "loading").catch(() => "loading"))),
      15_000);
    if (answers === TIMEOUT) return this.dead ? State.DEAD : State.LOADING;
    let best = "loading";
    for (const a of answers as string[]) if ((PRIORITY[a] ?? 0) > (PRIORITY[best] ?? 0)) best = a;
    // The "continue on this browser" launcher has no name box yet: it reads as loading, advance() clicks through it.
    if (best === State.IN_MEETING) this.joined = true;
    return best as State;
  }

  private async button(name: RegExp): Promise<Locator | null> {
    for (const frame of this.page?.frames() ?? []) {
      try {
        const loc = frame.getByRole("button", { name });
        if ((await loc.count()) && (await loc.first().isVisible())) return loc.first();
      } catch { /* frame detached */ }
    }
    return null;
  }

  private async field(selectors: string[]): Promise<Locator | null> {
    for (const frame of this.page?.frames() ?? []) {
      for (const sel of selectors) {
        try { const l = frame.locator(sel); if (await l.count()) return l.first(); } catch { /* detached */ }
      }
    }
    return null;
  }

  async advance(state: State): Promise<void> {
    try {
      if (state === State.LOADING) {
        const go = await this.button(CONTINUE_IN_BROWSER);
        if (go && Date.now() - this.lastClick > 10_000) {
          log.info("continuing on the web client");
          this.lastClick = Date.now();
          await go.click();
        }
      } else if (state === State.PREJOIN) {
        // With no camera or microphone (the recorder has none), Join asks "Are you sure you don't want audio or video?" and waits.
        const noMedia = await this.button(CONTINUE_WITHOUT_MEDIA);
        if (noMedia) { log.info("continuing without audio or video"); await noMedia.click(); return; }
        const name = await this.field(MARKERS.name);
        if (name) {
          try { if ((await name.inputValue()) !== this.displayName && (await name.isEditable())) await name.fill(this.displayName); } catch { /* detached */ }
        }
        const btn = await this.button(JOIN_BUTTON);
        if (btn && (await btn.isEnabled()) && Date.now() - this.lastClick > 10_000) {
          log.info(`clicking Join as "${this.displayName}"`);
          this.lastClick = Date.now();
          await btn.click();
          try { await this.page?.mouse.move(this.width - 2, this.height - 2); } catch { /* gone */ }
        }
      }
    } catch (e) { log.debug(`advance(${state}) hiccup`, e); }
  }
}

// --- the platform ----------------------------------------------------------------

export const teams: Platform = {
  id: "teams",
  label: "Microsoft Teams",
  methods: ["screen"],
  savedLogin: false,
  loginId: "teams",

  match: (link) => parse(link) !== null,

  normalize(link) {
    const p = parse(link);
    if (!p) throw new Error("link must be an https://teams.microsoft.com/l/meetup-join/... or https://teams.live.com/meet/... Teams meeting link");
    return link.trim();
  },

  /** A Teams invite in free text (an agenda or a city page). */
  extractLink(text) {
    for (const m of text.matchAll(/https:\/\/teams\.(?:microsoft|live)\.com\/[^\s"'<>)\]]+/gi)) {
      const l = m[0].replace(/&amp;/g, "&").replace(/[.,;:]+$/, "");
      if (parse(l)) return l;
    }
    return undefined;
  },

  /** An invite is already public (the city publishes it), but only the front of it is shown as an id. */
  publicId(link) {
    const p = parse(link);
    if (!p) return "?";
    if (p.kind === "meet") return p.id;
    const thread = decodeURIComponent(p.rest.split("/")[0]);
    return thread.replace(/^19:(meeting_)?/, "").slice(0, 8) || "?";
  },

  publicUrl(link) { return parse(link) ? link.trim() : undefined; },

  create(link, o: SessionOpts) {
    return new TeamsSession(link, o.displayName, o.width, o.height, o.auth);
  },
};
