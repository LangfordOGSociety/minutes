/**
 * Prometheus metrics without a dependency: counters, gauges and histograms in the text exposition format, and `routeOf`, which turns a
 * request path into a bounded route name ("/m/:slug") so "traffic per URL" has a few dozen series, not one per meeting.
 *
 * Served on its own port (METRICS_PORT, serve.ts), never through the ingress, so it needs no sign-in and is not public.
 */

type Labels = Record<string, string>;

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
const fmt = (l: Labels) => { const k = Object.keys(l).sort(); return k.length ? "{" + k.map((x) => `${x}="${esc(l[x])}"`).join(",") + "}" : ""; };
const key = (l: Labels) => fmt(l);
const num = (n: number) => (Number.isFinite(n) ? String(n) : n > 0 ? "+Inf" : n < 0 ? "-Inf" : "NaN");

abstract class Metric {
  constructor(readonly name: string, readonly help: string, readonly type: "counter" | "gauge" | "histogram") {}
  abstract lines(): string[];
  head(): string[] { return [`# HELP ${this.name} ${this.help.replace(/\n/g, " ")}`, `# TYPE ${this.name} ${this.type}`]; }
}

export class Counter extends Metric {
  private v = new Map<string, { l: Labels; n: number }>();
  constructor(name: string, help: string) { super(name, help, "counter"); }
  inc(l: Labels = {}, n = 1): void { const k = key(l), e = this.v.get(k); if (e) e.n += n; else this.v.set(k, { l, n }); }
  get(l: Labels = {}): number { return this.v.get(key(l))?.n ?? 0; }
  lines(): string[] { return [...this.head(), ...[...this.v.entries()].map(([k, e]) => `${this.name}${k} ${num(e.n)}`)]; }
}

export class Gauge extends Metric {
  private v = new Map<string, { l: Labels; n: number }>();
  constructor(name: string, help: string) { super(name, help, "gauge"); }
  set(l: Labels, n: number): void { this.v.set(key(l), { l, n }); }
  reset(): void { this.v.clear(); }
  get(l: Labels = {}): number | undefined { return this.v.get(key(l))?.n; }
  lines(): string[] { return [...this.head(), ...[...this.v.entries()].map(([k, e]) => `${this.name}${k} ${num(e.n)}`)]; }
}

export class Histogram extends Metric {
  private v = new Map<string, { l: Labels; counts: number[]; sum: number; n: number }>();
  constructor(name: string, help: string, readonly buckets: number[]) { super(name, help, "histogram"); }
  observe(l: Labels, x: number): void {
    const k = key(l);
    let e = this.v.get(k);
    if (!e) { e = { l, counts: this.buckets.map(() => 0), sum: 0, n: 0 }; this.v.set(k, e); }
    this.buckets.forEach((b, i) => { if (x <= b) e!.counts[i]++; });
    e.sum += x; e.n++;
  }
  lines(): string[] {
    const out = this.head();
    for (const e of this.v.values()) {
      this.buckets.forEach((b, i) => out.push(`${this.name}_bucket${fmt({ ...e.l, le: String(b) })} ${e.counts[i]}`));
      out.push(`${this.name}_bucket${fmt({ ...e.l, le: "+Inf" })} ${e.n}`, `${this.name}_sum${fmt(e.l)} ${num(e.sum)}`, `${this.name}_count${fmt(e.l)} ${e.n}`);
    }
    return out;
  }
}

export class Registry {
  private metrics: Metric[] = [];
  private scrapes: (() => void)[] = [];
  counter(name: string, help: string): Counter { const m = new Counter(name, help); this.metrics.push(m); return m; }
  gauge(name: string, help: string): Gauge { const m = new Gauge(name, help); this.metrics.push(m); return m; }
  histogram(name: string, help: string, buckets: number[]): Histogram { const m = new Histogram(name, help, buckets); this.metrics.push(m); return m; }
  /** Run before each render, to set the gauges that are read at scrape time (counts from the database, sizes, ages). */
  onScrape(f: () => void): void { this.scrapes.push(f); }
  render(): string {
    for (const f of this.scrapes) { try { f(); } catch { /* a failing collector must not hide the others */ } }
    return this.metrics.flatMap((m) => m.lines()).join("\n") + "\n";
  }
}

export type Audience = "public" | "admin" | "account";

/**
 * The route a request path belongs to, with ids and slugs replaced, and who it is for. Unknown paths are "other" (so a scanner
 * trying thousands of paths is one series). Keep in step with serve.ts when a route is added.
 */
export function routeOf(pathname: string): { route: string; audience: Audience; slug?: string } {
  const p = pathname.replace(/\/+$/, "") || "/";
  const s = p.split("/").slice(1);
  const pub = (route: string, slug?: string) => ({ route, audience: "public" as const, ...(slug ? { slug } : {}) });
  const adm = (route: string) => ({ route, audience: "admin" as const });
  const acc = (route: string) => ({ route, audience: "account" as const });
  switch (s[0]) {
    case "": return pub("/");
    case "search": return pub("/search");
    case "developers": return pub("/developers");
    case "m": return s.length === 2 ? pub("/m/:slug", s[1]) : pub("other");
    case "embed": return s.length === 2 ? pub(s[1] === "upcoming" ? "/embed/upcoming" : "/embed/:slug") : pub("other");
    case "media": return s.length === 3 ? pub("/media/:slug/:file") : pub("other");
    case "doc": return s.length === 3 ? pub("/doc/:id/:name") : pub("other");
    case "oembed": return pub("/oembed");
    case "mcp": return pub("/mcp");
    case "robots.txt": case "sitemap.xml": return pub("/" + s[0]);
    case "alerts": return pub("/alerts/:token/stop");
    case "login": case "account": return acc("/" + s[0]);
    case "admin": return adm(s[1] === "media" ? "/admin/media/:slug/:file" : s[1] === "feeds" ? "/admin/feeds" : s[1] === "flags" ? "/admin/flags" : s[1] === "training" ? "/admin/training" : s[1] === "words" ? "/admin/words" : "/admin");
    case "api": {
      switch (s[1]) {
        case "meetings": return pub(s.length === 2 ? "/api/meetings" : s[3] === "status" ? "/api/meetings/:id/status" : s[3] === "flags" ? "/api/meetings/:id/flags" : s[3] === "speakers" ? "/api/meetings/:id/speakers" : "/api/meetings/:id");
        case "changes": case "search": case "recordings": case "docs": case "status": return pub("/api/" + s[1]);
        case "v1": {
          const r = s.slice(2);
          return pub("/api/v1/" + r.map((x, i) => (r[0] === "meetings" && i === 1 ? ":id" : r[0] === "meetings" && i === 3 ? ":name" : x)).join("/").replace(/\/$/, ""));
        }
        case "admin": return adm("/api/admin");
        case "account": case "login": case "logout": case "me": case "signup": case "verify": case "forgot": case "reset": case "password": case "session": return acc("/api/" + s[1]);
        case "alerts": return pub("/api/alerts");
        default: return pub("other");
      }
    }
    default: return pub("other");
  }
}
