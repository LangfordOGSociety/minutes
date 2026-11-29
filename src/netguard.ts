/**
 * Requests the server makes for a feed, a document or an agenda must go to the public internet, never to the pod network, the node,
 * link-local metadata or loopback. A name is resolved and every address checked, and a redirect is checked again at each hop
 * (a public page can send you to 10.x.x.x). `guardedFetch` does both; `checkUrl` is the check alone, for a browser's requests.
 */
import dns from "node:dns/promises";
import net from "node:net";

/** An address a public web page is served from: not loopback, private, link-local, unique-local, mapped or unspecified. */
export function isPublicAddress(a: string): boolean {
  if (net.isIPv4(a)) {
    const [x, y] = a.split(".").map(Number);
    return !(x === 10 || x === 127 || x === 0 || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127) || x >= 224);
  }
  if (net.isIPv6(a)) {
    const l = a.toLowerCase();
    return !(l === "::1" || l === "::" || l.startsWith("fe80") || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("::ffff:"));
  }
  return false;
}

export type Lookup = (host: string) => Promise<string[]>;
const systemLookup: Lookup = async (host) => (await dns.lookup(host, { all: true })).map((a) => a.address);

/** True when `url` is http(s), has no credentials, and every address its host resolves to is public. */
export async function checkUrl(url: string | URL, lookup: Lookup = systemLookup): Promise<boolean> {
  // Only the test run sets this (package.json): its fixtures are servers on 127.0.0.1. Never set it on a deployment.
  if (process.env.MINUTES_ALLOW_PRIVATE_HOSTS === "1") return /^https?:/i.test(String(url));
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) return false;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  try {
    const addrs = net.isIP(host) ? [host] : await lookup(host);
    return addrs.length > 0 && addrs.every(isPublicAddress);
  } catch { return false; }
}

/** fetch that follows up to 5 redirects itself, checking every hop. Throws when a hop is not public. */
export async function guardedFetch(url: string, init: RequestInit = {}, o: { fetchImpl?: typeof fetch; lookup?: Lookup } = {}): Promise<Response> {
  const doFetch = o.fetchImpl ?? fetch;
  let cur = url;
  for (let hop = 0; hop <= 5; hop++) {
    if (!(await checkUrl(cur, o.lookup))) throw new Error(`refusing ${new URL(cur, "http://x").host}: not a public http(s) address`);
    const r = await doFetch(cur, { ...init, redirect: "manual" });
    const loc = r.headers.get("location");
    if (r.status >= 300 && r.status < 400 && loc) {
      await r.body?.cancel().catch(() => {});
      cur = new URL(loc, cur).toString();
      // A redirect that changes the method (301/302/303 on POST) becomes a GET without a body.
      if (r.status === 303 || ((r.status === 301 || r.status === 302) && init.method && init.method !== "GET" && init.method !== "HEAD")) init = { ...init, method: "GET", body: undefined };
      continue;
    }
    return r;
  }
  throw new Error("too many redirects");
}

/**
 * Make a browser context refuse any request (page loads, scripts, fetches, and each redirect hop) to a non-public address.
 * Answers per host are remembered for a minute, so a page's many requests cost a few lookups.
 */
export async function guardBrowser(ctx: { route(url: string, h: (route: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => unknown): Promise<void> }, lookup?: Lookup): Promise<void> {
  const known = new Map<string, { ok: boolean; at: number }>();
  await ctx.route("**/*", async (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    let host = "";
    try { host = new URL(url).host; } catch { return route.abort(); }
    let k = known.get(host);
    if (!k || Date.now() - k.at > 60_000) { k = { ok: await checkUrl(url, lookup), at: Date.now() }; known.set(host, k); }
    return k.ok ? route.continue() : route.abort();
  });
}
