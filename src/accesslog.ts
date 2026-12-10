/**
 * An access-log line with the client's User-Agent, in logfmt (`| logfmt` in Loki), for when someone needs to know which browser, script or
 * scanner is behind a pattern in the metrics. Off unless LOG_USER_AGENT=1: a user agent plus an address is personal data of a kind, so it
 * is not kept by default, and the log collector's retention (14 days) is its only home.
 *
 * Never logged: the query string (search words, tokens), cookies, Authorization, Referer. A path that carries a secret (the alert stop
 * link) is logged as its route pattern instead.
 */
import type { Audience } from "./metrics.js";

const clean = (s: string, max: number) => s.replace(/[\u0000-\u001f\u007f"\\]/g, "").slice(0, max);

export function accessLine(e: { method: string; path: string; route: string; audience: Audience; status: number; ms: number; ip: string; ua: string | undefined; now?: Date }): string {
  const raw = e.path.split("?")[0];
  // A path segment after /api/alerts is the unsubscribe token. The metrics route stays /api/alerts.
  const path = e.route === "/alerts/:token/stop" ? e.route
    : e.route === "/api/alerts" && raw.split("/").length > 3 ? "/api/alerts/:token"
    : clean(raw, 200);
  return `ts=${(e.now ?? new Date()).toISOString()} level=info component=access method=${e.method} path="${path}" route="${e.route}" audience=${e.audience} status=${e.status} ms=${Math.round(e.ms)} ip=${clean(e.ip, 64) || "-"} ua="${e.ua ? clean(e.ua, 200) : "-"}"\n`;
}
