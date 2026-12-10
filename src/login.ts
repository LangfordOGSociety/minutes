/**
 * One-time interactive sign-in. Opens a real browser window at the platform's
 * sign-in page (Zoom, or Teams with --platform teams); a human signs in (captcha, 2FA, SSO all work because it's a
 * person doing it). The session cookies are saved as Playwright storage state,
 * which the recorder loads into its own browser. No password is ever stored.
 *
 * Run it on a machine with a screen (e.g. your laptop), then copy or mount
 * the file into the container. Storage state is plain JSON, so it moves
 * between platforms, unlike a Chrome profile.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { ZOOM_SIGNED_IN, zoomLogin, type LoginKind } from "./logins.js";
import { logger } from "./util.js";

const log = logger("login");

// Kept here for older imports; the sign-ins themselves are in logins.ts.
export const SIGNED_IN = ZOOM_SIGNED_IN;

export function saveStorageState(file: string, state: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  // A unique name: two captures ending together must not share one temp file.
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* not written */ }
    throw e;
  }
}

/** The interactive login replaces the saved session only after Zoom shows a signed-in page. */
export function replaceSavedLogin(signedIn: boolean): boolean {
  return signedIn;
}

export async function login(authFile: string, kind: LoginKind = zoomLogin): Promise<number> {
  let browser: Browser;
  try {
    // Prefer the installed Chrome: current version, and it's a normal browser
    // for a human to sign in with.
    browser = await chromium.launch({ channel: "chrome", headless: false });
  } catch {
    browser = await chromium.launch({ headless: false });
  }
  const ctx = await browser.newContext({ viewport: null });
  const page = await ctx.newPage();
  let open = true;
  browser.on("disconnected", () => { open = false; });
  page.on("close", () => { open = false; });

  // Some sign-ins first load on the app's own address and redirect a moment later: only count a signed-in page once the sign-in page has been seen.
  let sawSignIn = !kind.signInHost;
  page.on("framenavigated", (f) => {
    try { if (f === page.mainFrame() && kind.signInHost?.test(new URL(f.url()).hostname)) sawSignIn = true; } catch { /* not a URL */ }
  });
  await page.goto(kind.signInUrl);
  log.info(`sign in to ${kind.label} in the browser window; session will be saved to ${authFile}`);

  // Don't call ctx.storageState() in this loop: in a headed browser it opens
  // a page per origin to read localStorage, which pops tabs and steals focus.
  // Poll the URL. Closing the window before a signed-in page leaves the previous file alone.
  let saved = false;
  let signedIn = false;
  while (open) {
    try {
      if (sawSignIn && kind.signedIn(page.url())) {
        signedIn = true;
        await new Promise((r) => setTimeout(r, 2_000)); // let post-login cookies settle
        saveStorageState(authFile, await ctx.storageState());
        saved = true;
        log.info("signed in, session saved; closing the window");
        break;
      }
    } catch { /* window closing */ }
    await new Promise((r) => setTimeout(r, 2_000));
  }
  try { await browser.close(); } catch { /* already closed */ }

  if (replaceSavedLogin(signedIn)) return 0;
  log.warn(saved
    ? `window closed before sign-in was detected; left the previous session in ${authFile}`
    : "window closed before sign-in was detected; nothing was saved");
  return 1;
}
