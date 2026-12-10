/**
 * Requests the server makes for a feed, a document or an agenda must go to the public internet, never to the pod network, the node,
 * link-local metadata or loopback. A name is resolved and every address checked, and a redirect is checked again at each hop
 * (a public page can send you to 10.x.x.x). `guardedFetch` does both; `checkUrl` is the check alone, for a browser's requests.
 */
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { Readable } from "node:stream";
import zlib from "node:zlib";

/**
 * One request that connects only to `addrs` (already checked), whatever the name resolves to later. Node's fetch can't do this
 * without the undici package (there is no `node:undici`), so it's node:http(s) with a fixed `lookup`; TLS still checks the
 * certificate against the name in the URL. The body is decompressed like fetch does. Never follows a redirect.
 */
export async function pinnedRequest(url: string, init: RequestInit, addrs: string[]): Promise<Response> {
  const u = new URL(url);
  const secure = u.protocol === "https:";
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((v, k) => { headers[k] = v; });
  if (!headers["accept-encoding"]) headers["accept-encoding"] = "gzip, deflate, br";
  let body: Buffer | undefined;
  if (init.body != null) {
    const b = init.body;
    body = typeof b === "string" ? Buffer.from(b) : b instanceof URLSearchParams ? Buffer.from(b.toString()) : Buffer.from(b as ArrayBuffer | Uint8Array);
    if (b instanceof URLSearchParams && !headers["content-type"]) headers["content-type"] = "application/x-www-form-urlencoded;charset=UTF-8";
    headers["content-length"] = String(body.length);
  }
  return await new Promise<Response>((resolve, reject) => {
    const req = (secure ? https : http).request(u, {
      method: init.method ?? "GET", headers, lookup: pinnedLookup(addrs) as never, signal: init.signal ?? undefined, servername: net.isIP(u.hostname) ? undefined : u.hostname,
    } as http.RequestOptions, (res) => {
      const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
      let out: NodeJS.ReadableStream = res;
      if (enc === "gzip" || enc === "x-gzip") out = res.pipe(zlib.createGunzip());
      else if (enc === "deflate") out = res.pipe(zlib.createInflate());
      else if (enc === "br") out = res.pipe(zlib.createBrotliDecompress());
      const h = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        if (v === undefined || (out !== res && (k === "content-encoding" || k === "content-length"))) continue;
        for (const x of Array.isArray(v) ? v : [v]) h.append(k, x);
      }
      const status = res.statusCode ?? 502;
      const nobody = status === 204 || status === 205 || status === 304 || req.method === "HEAD";
      if (out !== res) res.on("error", (e) => (out as zlib.Gunzip).destroy(e));
      resolve(new Response(nobody ? null : (Readable.toWeb(out as Readable) as ReadableStream<Uint8Array>), { status, statusText: res.statusMessage ?? "", headers: h }));
      if (nobody) res.resume();
    });
    req.on("error", reject);
    req.end(body);
  });
}

/** An address a public web page is served from: not loopback, private, link-local, unique-local, mapped or unspecified. */
export function isPublicAddress(a: string): boolean {
  if (net.isIPv4(a)) {
    const [x, y] = a.split(".").map(Number);
    return !(x === 10 || x === 127 || x === 0 || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127) || x >= 224);
  }
  if (net.isIPv6(a)) {
    const l = a.toLowerCase();
    const first = l.startsWith("::") ? 0 : parseInt(l.split(":")[0], 16);
    // fe80::/10 is fe80 through febf, not only the fe80 hextet. ff00::/8 is multicast.
    const linkLocal = first >= 0xfe80 && first <= 0xfebf;
    const multicast = first >= 0xff00 && first <= 0xffff;
    return !(l === "::1" || l === "::" || linkLocal || multicast || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("::ffff:"));
  }
  return false;
}

export type Lookup = (host: string) => Promise<string[]>;
const systemLookup: Lookup = async (host) => (await dns.lookup(host, { all: true })).map((a) => a.address);

/** The public addresses `url` resolved to, or null when it must not be fetched. An empty list means the private-host test switch is on. */
async function publicAddrs(url: string | URL, lookup: Lookup): Promise<string[] | null> {
  // Only the test run sets this (package.json): its fixtures are servers on 127.0.0.1. Never set it on a deployment.
  if (process.env.MINUTES_ALLOW_PRIVATE_HOSTS === "1") return /^https?:/i.test(String(url)) ? [] : null;
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) return null;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  try {
    const addrs = net.isIP(host) ? [host] : await lookup(host);
    return addrs.length > 0 && addrs.every(isPublicAddress) ? addrs : null;
  } catch { return null; }
}

/** True when `url` is http(s), has no credentials, and every address its host resolves to is public. */
export async function checkUrl(url: string | URL, lookup: Lookup = systemLookup): Promise<boolean> {
  return (await publicAddrs(url, lookup)) !== null;
}

/** fetch that follows up to 5 redirects itself, checking every hop. Throws when a hop is not public. */
export async function guardedFetch(url: string, init: RequestInit = {}, o: { fetchImpl?: typeof fetch; lookup?: Lookup } = {}): Promise<Response> {
  const doFetch = o.fetchImpl ?? fetch;
  let cur = url;
  for (let hop = 0; hop <= 5; hop++) {
    const addrs = await publicAddrs(cur, o.lookup ?? systemLookup);
    if (!addrs) throw new Error(`refusing ${new URL(cur, "http://x").host}: not a public http(s) address`);
    // Connect to the addresses just checked. A later lookup of the same name must not be able to point elsewhere.
    const r = !o.fetchImpl && addrs.length ? await pinnedRequest(cur, { ...init, redirect: "manual" }, addrs) : await doFetch(cur, { ...init, redirect: "manual" });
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
 * Every request is checked again: a name can start answering a private address after the first lookup.
 */
export async function guardBrowser(ctx: { route(url: string, h: (route: { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> }) => unknown): Promise<void> }, lookup?: Lookup): Promise<void> {
  await ctx.route("**/*", async (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    try { new URL(url); } catch { return route.abort(); }
    return (await checkUrl(url, lookup)) ? route.continue() : route.abort();
  });
}

/** A dns.lookup stand-in that returns only the addresses already accepted, so the connection cannot be pointed somewhere else. */
export function pinnedLookup(addrs: string[]) {
  const list = addrs.map((address) => ({ address, family: address.includes(":") ? 6 : 4 as 4 | 6 }));
  return (_hostname: string, options: unknown, cb?: (err: NodeJS.ErrnoException | null, address: string | { address: string; family: number }[], family?: number) => void) => {
    const done = typeof options === "function" ? options as typeof cb : cb;
    const all = typeof options === "object" && options !== null && (options as { all?: boolean }).all;
    if (all) done?.(null, list);
    else done?.(null, list[0]?.address ?? "", list[0]?.family ?? 4);
  };
}
