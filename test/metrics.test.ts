import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { Registry, routeOf } from "../src/metrics.js";
import { fixtures } from "./fixtures.js";
import { fakeSource } from "./fixtures.js";
import { tmpDir, type HasAfter } from "./helpers.js";
import { Client, startApp } from "./server.js";

describe("routes", () => {
  it("replace ids and slugs, so traffic per URL has a few dozen series", () => {
    const r = (p: string) => routeOf(p).route;
    assert.equal(r("/"), "/");
    assert.equal(r("/m/langford-council-2026-11-24"), "/m/:slug");
    assert.equal(routeOf("/m/langford-council-2026-11-24").slug, "langford-council-2026-11-24");
    assert.equal(r("/m/a/b"), "other");
    assert.equal(r("/media/council-a/council-a.mp4"), "/media/:slug/:file");
    assert.equal(r("/embed/council-a"), "/embed/:slug"); assert.equal(r("/embed/upcoming"), "/embed/upcoming");
    assert.equal(r("/api/meetings"), "/api/meetings"); assert.equal(r("/api/meetings/x"), "/api/meetings/:id"); assert.equal(r("/api/meetings/x/status"), "/api/meetings/:id/status");
    assert.equal(r("/api/v1/meetings/x/files/y.mp4"), "/api/v1/meetings/:id/files/:name");
    assert.equal(r("/api/v1/search"), "/api/v1/search");
    assert.equal(r("/doc/12/agenda.pdf"), "/doc/:id/:name");
    assert.equal(r("/alerts/abc123/stop"), "/alerts/:token/stop");
    assert.equal(r("/mcp"), "/mcp"); assert.equal(r("/search/"), "/search"); assert.equal(r("/developers"), "/developers");
    for (const junk of ["/wp-login.php", "/.env", "/api/whatever", "/a/b/c/d/e"]) assert.equal(r(junk), "other", junk);
    assert.equal(routeOf("/admin").audience, "admin"); assert.equal(routeOf("/api/admin/jobs/5").audience, "admin"); assert.equal(routeOf("/api/admin/jobs/5").route, "/api/admin");
    assert.equal(routeOf("/login").audience, "account"); assert.equal(routeOf("/m/x").audience, "public");
  });
});

describe("the registry", () => {
  it("renders counters, gauges and histograms in the Prometheus text format, escaping labels", () => {
    const r = new Registry();
    const c = r.counter("t_total", "A counter."), g = r.gauge("t_gauge", "A gauge."), h = r.histogram("t_seconds", "A histogram.", [1, 5]);
    c.inc({ a: 'x"y\\z\nw' }); c.inc({ a: 'x"y\\z\nw' }, 2); g.set({}, 7); h.observe({ route: "/" }, 0.5); h.observe({ route: "/" }, 3); h.observe({ route: "/" }, 9);
    let scraped = 0; r.onScrape(() => { scraped++; g.set({ k: "v" }, 1); });
    r.onScrape(() => { throw new Error("one collector failing hides nothing"); });
    const out = r.render();
    assert.equal(scraped, 1);
    assert.match(out, /# TYPE t_total counter\nt_total\{a="x\\"y\\\\z\\nw"\} 3\n/);
    assert.match(out, /t_gauge 7\nt_gauge\{k="v"\} 1\n/);
    assert.match(out, /t_seconds_bucket\{le="1",route="\/"\} 1\nt_seconds_bucket\{le="5",route="\/"\} 2\nt_seconds_bucket\{le="\+Inf",route="\/"\} 3\nt_seconds_sum\{route="\/"\} 12.5\nt_seconds_count\{route="\/"\} 3/);
    assert.ok(out.endsWith("\n"));
  });
});

describe("the server's metrics", () => {
  async function boot(t: TestContext) {
    const cleanups: (() => unknown)[] = [];
    t.after(async () => { for (const f of cleanups.reverse()) await f(); });
    const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
    const out = path.join(tmpDir(hooks), "rec");
    const { app, base } = await startApp(hooks, out, { pollFeeds: false });
    fixtures(app, out);
    return { app, base, hooks };
  }
  const val = (text: string, re: RegExp) => { const m = re.exec(text); return m ? Number(m[1]) : null; };

  it("counts public traffic per route (not per URL), meeting page views, and bytes", async (t) => {
    const { app, base } = await boot(t);
    const c = new Client(base);
    await c.get("/"); await c.get("/"); await c.get("/search");
    await c.get("/m/council-a"); await c.get("/m/council-a"); await c.get("/m/live-e");
    await c.get("/m/no-such-meeting");
    await c.get("/media/council-a/council-a.vtt");
    await c.get("/wp-login.php"); await c.get("/.env");
    await c.get("/api/meetings?scope=past");
    await new Promise((r) => setTimeout(r, 30));   // counted when the response closes
    const m = app.metrics.render();
    assert.equal(val(m, /minutes_http_requests_total\{audience="public",method="GET",route="\/",status="2xx"\} (\d+)/), 2);
    assert.equal(val(m, /minutes_http_requests_total\{audience="public",method="GET",route="\/m\/:slug",status="2xx"\} (\d+)/), 3);
    assert.equal(val(m, /minutes_http_requests_total\{audience="public",method="GET",route="\/m\/:slug",status="4xx"\} (\d+)/), 1);
    assert.equal(val(m, /minutes_http_requests_total\{audience="public",method="GET",route="other",status="4xx"\} (\d+)/), 2, "scanner paths are one series");
    assert.doesNotMatch(m, /wp-login|\.env|route="\/m\/council-a"/, "no per-URL labels");
    assert.equal(val(m, /minutes_meeting_page_views_total\{meeting="council-a"\} (\d+)/), 2);
    assert.equal(val(m, /minutes_meeting_page_views_total\{meeting="live-e"\} (\d+)/), 1);
    assert.doesNotMatch(m, /meeting="no-such-meeting"/, "only pages that loaded");
    assert.ok((val(m, /minutes_http_response_bytes_total\{route="\/media\/:slug\/:file"\} (\d+)/) ?? 0) > 0);
    assert.ok((val(m, /minutes_http_request_duration_seconds_count\{route="\/"\} (\d+)/) ?? 0) >= 2);
  });

  it("reads meetings, recordings, captures and the database at scrape time", async (t) => {
    const { app } = await boot(t);
    const m = app.metrics.render();
    assert.match(m, /minutes_meetings_known\{state="public"\} \d+/);
    assert.ok((val(m, /minutes_recordings\{transcript="done"\} (\d+)/) ?? 0) >= 1);
    assert.ok((val(m, /minutes_recordings_video_bytes (\d+)/) ?? 0) > 0);
    assert.match(m, /minutes_captures\{status="[a-z]+"\} \d+/);
    assert.ok((val(m, /minutes_database_bytes (\d+)/) ?? 0) > 0);
    assert.ok((val(m, /minutes_process\{what="resident_bytes"\} (\d+)/) ?? 0) > 1e6);
    assert.match(m, /minutes_build_info\{node="v\d+/);
  });

  it("counts feed runs and shows each feed's last and next run", async (t) => {
    const { app, base, hooks } = await boot(t);
    const src = await fakeSource(hooks);
    await app.accounts.create({ email: "admin@example.com", role: "admin", password: "admin password 1" });
    const admin = new Client(base);
    await admin.login("admin@example.com", "admin password 1");
    const feed = (await admin.post("/api/admin/feeds", { name: "Langford", parser: "test-json", config: { url: src.url }, slugPrefix: "langford", policy: "list_only" })).json;
    src.state.meetings = [{ id: "m1", title: "Council", start: new Date(Date.now() + 48 * 3_600_000).toISOString() }];
    await admin.post(`/api/admin/feeds/${feed.id}/run`);
    src.state.etag = "v2"; src.state.meetings.push({ id: "m2", title: "Committee", start: new Date(Date.now() + 72 * 3_600_000).toISOString() });
    await admin.post(`/api/admin/feeds/${feed.id}/run`);
    src.state.fail = true; src.state.etag = "v3";
    await admin.post(`/api/admin/feeds/${feed.id}/run`);
    const m = app.metrics.render();
    assert.ok((val(m, /minutes_feed_runs_total\{feed="Langford",status="ok",trigger="manual"\} (\d+)/) ?? 0) >= 1, m.split("\n").filter((l) => /feed_runs/.test(l)).join("\n"));
    assert.ok((val(m, /minutes_feed_runs_total\{feed="Langford",status="error",trigger="manual"\} (\d+)/) ?? 0) >= 1);
    assert.ok((val(m, /minutes_feed_run_duration_seconds_count\{feed="Langford"\} (\d+)/) ?? 0) >= 3);
    assert.ok((val(m, /minutes_feed_changes_total\{feed="Langford"\} (\d+)/) ?? 0) >= 1);
    assert.match(m, /minutes_feed_info\{enabled="true",feed="Langford",interval_minutes="\d+"\} 1/);
    assert.ok((val(m, /minutes_feed_last_run_timestamp_seconds\{feed="Langford"\} ([\d.e+]+)/) ?? 0) > 1.7e9);
    assert.equal(val(m, /minutes_feed_consecutive_failures\{feed="Langford"\} (\d+)/), 1);
  });

  it("the metrics listener serves /metrics and nothing else, apart from the app", async (t) => {
    const { app } = await boot(t);
    const ms = app.metricsServer();
    await new Promise<void>((r) => ms.listen(0, "127.0.0.1", r));
    t.after(() => { ms.close(); });
    const port = (ms.address() as { port: number }).port;
    const ok = await fetch(`http://127.0.0.1:${port}/metrics`);
    assert.equal(ok.status, 200); assert.match(ok.headers.get("content-type") ?? "", /^text\/plain/);
    assert.match(await ok.text(), /# TYPE minutes_http_requests_total counter/);
    assert.equal((await fetch(`http://127.0.0.1:${port}/admin`)).status, 404);
    assert.equal((await fetch(`http://127.0.0.1:${port}/metrics`, { method: "POST" })).status, 404);
    // And the app's own port has no /metrics for the public.
    assert.equal((await new Client(app.server.address() ? `http://127.0.0.1:${(app.server.address() as { port: number }).port}` : "").get("/metrics")).status, 404);
  });

  it("the Grafana dashboard only uses metrics the app exports (deploy/grafana/minutes.json)", async (t) => {
    const { app } = await boot(t);
    // Make the labelled series exist: some traffic, one feed run.
    await new Client(`http://127.0.0.1:${(app.server.address() as { port: number }).port}`).get("/m/council-a");
    await new Promise((r) => setTimeout(r, 30));
    const exported = new Set([...app.metrics.render().matchAll(/^# TYPE (\S+) (\w+)/gm)].flatMap((m) => m[2] === "histogram" ? [m[1], `${m[1]}_bucket`, `${m[1]}_sum`, `${m[1]}_count`] : [m[1]]));
    const dash = JSON.parse(readFileSync(new URL("../../deploy/grafana/minutes.json", import.meta.url), "utf8"));
    assert.equal(dash.uid, "minutes-overview");
    const used = new Set<string>();
    for (const p of dash.panels) for (const q of p.targets ?? []) for (const m of String(q.expr).matchAll(/\bminutes_[a-z_]+/g)) used.add(m[0]);
    assert.ok(used.size > 15, [...used].join(" "));
    for (const m of used) assert.ok(exported.has(m), `the dashboard uses ${m}, which the app does not export`);
    assert.ok(dash.panels.filter((p: { type: string }) => p.type !== "row").every((p: { targets?: unknown[]; title: string }) => p.targets?.length && p.title), "every panel has a title and a query");
    const ids = dash.panels.map((p: { id: number }) => p.id);
    assert.equal(new Set(ids).size, ids.length, "panel ids are unique");
  });
});
