/**
 * Saved sign-ins for the platforms where a signed-in recorder helps: what each one is, how to tell it is still good, and how a
 * file saved by a human (`minutes login`) is read, checked and stored. Zoom needs one (it blocks anonymous bots); Teams doesn't
 * (guests can join, subject to the lobby), so its sign-in is optional.
 *
 * A saved sign-in is a Playwright storage state: cookies and local storage of the browser a person signed in with. It is a live
 * credential. It is only ever written 0600, never returned by an API (describeState gives counts and dates), never logged and
 * never audited beyond its counts. This module never sees a password: a person signs in themselves, in a browser window.
 */
import { existsSync, readFileSync, statSync } from "node:fs";

export interface LoginKind {
  id: "zoom" | "teams";
  label: string;
  /** Guests can join without it: a missing sign-in is not a problem (no alert). */
  optional: boolean;
  /** Keep a saved sign-in refreshed (a daily check) even while no scheduled capture uses it, so it is still good when one does. */
  keepWarm: boolean;
  signInUrl: string;
  /** A page that is only reachable when signed in (a signed-out browser is sent to a sign-in page). */
  checkUrl: string;
  /** Is this URL one a signed-in browser lands on? */
  signedIn(url: string): boolean;
  /** An interactive sign-in only counts after the window has been on one of these (the sign-in page itself): Teams first loads on its own address and redirects to sign-in a moment later. */
  signInHost?: RegExp;
  /** Cookie / origin hosts that belong to this sign-in; everything else in an uploaded file is dropped. */
  host: RegExp;
  /** Default file name next to the other saved sign-ins. */
  file: string;
}

// Where Zoom lands after a successful sign-in. Best guess; if it doesn't match, close the window yourself and the last periodic save is kept.
export const ZOOM_SIGNED_IN = /^https:\/\/([a-z0-9-]+\.)?zoom\.us\/(myhome|profile|meeting|user|home)|^https:\/\/app\.zoom\.us\/wc\/home/i;

export const zoomLogin: LoginKind = {
  id: "zoom", label: "Zoom", optional: false, keepWarm: false,
  signInUrl: "https://zoom.us/signin", checkUrl: "https://zoom.us/profile",
  signedIn: (url) => ZOOM_SIGNED_IN.test(url),
  host: /(^|\.)zoom\.us$/i, file: "zoom-auth.json",
};

/** Verified live (2026-12-03, signed out): teams.microsoft.com/v2/ loads, then redirects to login.microsoftonline.com within a second; teams.live.com/v2/ ends on teams.live.com/gather?source=RWCNotSignedIn. A signed-in browser stays in the app. */
export const teamsLogin: LoginKind = {
  id: "teams", label: "Microsoft Teams", optional: true, keepWarm: true,
  signInUrl: "https://teams.microsoft.com/v2/", checkUrl: "https://teams.microsoft.com/v2/",
  signedIn(url) {
    try {
      const u = new URL(url);
      return /^teams\.(microsoft|live)\.com$/i.test(u.hostname) && !/login|signin|oauth|^\/gather/i.test(u.pathname);
    } catch { return false; }
  },
  signInHost: /^(login\.(live|microsoftonline|microsoft)\.com|account\.live\.com)$/i,
  host: /(^|\.)(microsoft\.com|microsoftonline\.com|microsoftonline-p\.com|live\.com|office\.com|office365\.com|msauth\.net|msftauth\.net|sharepoint\.com)$/i,
  file: "teams-auth.json",
};

export const LOGINS: readonly LoginKind[] = [zoomLogin, teamsLogin];
export const loginKind = (id: string): LoginKind | undefined => LOGINS.find((l) => l.id === id);

const MAX_STATE_BYTES = 1_000_000;

export class LoginFileError extends Error {}

/**
 * A storage-state object that was uploaded (or read), reduced to what this sign-in may hold: only cookies and origins on the platform's own
 * hosts. Throws LoginFileError with a message for the person uploading it.
 */
export function sanitizeState(kind: LoginKind, input: unknown): { state: { cookies: unknown[]; origins: unknown[] }; kept: number; dropped: number } {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new LoginFileError("that isn't a saved sign-in file (expected the JSON that `minutes login` saves)");
  const s = input as { cookies?: unknown; origins?: unknown };
  if (!Array.isArray(s.cookies)) throw new LoginFileError("that isn't a saved sign-in file: it has no cookies list");
  const hostOf = (d: string) => d.replace(/^\./, "");
  const cookies = s.cookies.filter((c): c is { name: string; value: string; domain: string } =>
    !!c && typeof c === "object" && typeof (c as any).name === "string" && typeof (c as any).value === "string" && typeof (c as any).domain === "string");
  const keep = cookies.filter((c) => kind.host.test(hostOf(c.domain)));
  if (!keep.length) throw new LoginFileError(`that file has no ${kind.label} cookies: sign in to ${kind.label} with \`minutes login --platform ${kind.id}\` and upload the file it saves`);
  const origins = (Array.isArray(s.origins) ? s.origins : []).filter((o): o is { origin: string } => {
    try { return !!o && typeof (o as any).origin === "string" && kind.host.test(new URL((o as any).origin).hostname); } catch { return false; }
  });
  if (JSON.stringify({ keep, origins }).length > MAX_STATE_BYTES) throw new LoginFileError("that sign-in file is too large");
  return { state: { cookies: keep, origins }, kept: keep.length, dropped: cookies.length - keep.length };
}

export interface StateInfo {
  present: boolean;
  cookies: number;
  /** The earliest expiry among cookies that expire (session cookies, which end with the browser, are not counted), or null. */
  expiresAt: string | null;
  updatedAt: string | null;
}

/** What may be told about a saved file: counts and dates, never a value. */
export function describeState(file: string | null): StateInfo {
  if (!file || !existsSync(file)) return { present: false, cookies: 0, expiresAt: null, updatedAt: null };
  try {
    const st = JSON.parse(readFileSync(file, "utf8")) as { cookies?: { expires?: number }[] };
    const cookies = Array.isArray(st.cookies) ? st.cookies : [];
    const exp = cookies.map((c) => c.expires).filter((e): e is number => typeof e === "number" && e > 0);
    return { present: true, cookies: cookies.length, expiresAt: exp.length ? new Date(Math.min(...exp) * 1000).toISOString() : null, updatedAt: statSync(file).mtime.toISOString() };
  } catch {
    return { present: true, cookies: 0, expiresAt: null, updatedAt: null };
  }
}
