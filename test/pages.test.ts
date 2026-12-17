/**
 * The pages in Chromium against the real server: sign-in, the forced
 * password change, the admin page. Needs Playwright's Chromium.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright";
import type { App } from "../src/serve.js";
import { tmpDir, type HasAfter } from "./helpers.js";
import { startApp } from "./server.js";
import { fakeSource, fixtures } from "./fixtures.js";
import { MemoryMailer } from "./smtp.js";

function skipReason(): string | false {
  if (existsSync(chromium.executablePath())) return false;
  if (process.env.CI) throw new Error("Playwright's Chromium is required in CI");
  return "Playwright Chromium not installed";
}

describe("pages in Chromium", { skip: skipReason() }, () => {
  let browser: Browser, app: App, base: string;
  const cleanups: (() => unknown)[] = [];
  before(async () => {
    const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
    // Chromium drops __Host- cookies on plain http, so this runs as compose
    // does (COOKIE_SECURE=0). The production cookie header is checked in
    // http.test.ts.
    ({ app, base } = await startApp(hooks, path.join(tmpDir(hooks), "rec"), { secureCookie: false }));
    browser = await chromium.launch();
  });
  after(async () => {
    await browser?.close();
    for (const f of cleanups.reverse()) await f();
  });

  it("sign in with a one-time password, choose a new one, land on the admin page", async () => {
    await app.accounts.create({ email: "admin@example.com", role: "admin", password: "one-time-pass", mustChange: true });
    const page = await (await browser.newContext()).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto(base + "/admin");
    assert.equal(new URL(page.url()).pathname, "/login");
    await page.fill("#email", "admin@example.com");
    await page.fill("#password", "wrong password");
    await page.click("#loginform button");
    await page.waitForSelector("#loginmsg.err");
    assert.equal(await page.textContent("#loginmsg"), "wrong email or password");

    await page.fill("#password", "one-time-pass");
    await page.click("#loginform button");
    await page.waitForSelector("#change:not([hidden])");
    assert.equal(await page.isVisible("#changehint"), true);
    assert.equal(await page.isVisible("#current"), false);   // the one-time password is reused
    await page.fill("#new", "my own long password");
    await page.fill("#confirm", "my own long password");
    await page.click("#changeform button");
    // (No waitForFunction: the page's CSP rightly refuses eval.)
    await Promise.race([page.waitForURL(base + "/admin"), page.waitForSelector("#changemsg.err")]);
    if (new URL(page.url()).pathname !== "/admin") assert.fail("password change: " + await page.textContent("#changemsg"));
    await page.waitForLoadState();
    await page.waitForSelector("#me .userbtn");
    await page.click("#me .userbtn");
    await page.waitForSelector("#me a[href='/account']");
    assert.match(await page.textContent("#me") ?? "", /admin@example.com/);
    await page.click("#nav-meetings");
    assert.equal(await page.textContent("#formtitle"), "Schedule a recording");

    // The Secure cookie held, and it's HttpOnly.
    const [c] = await page.context().cookies();
    assert.equal(c.name, "minutes_session");
    assert.equal(c.httpOnly, true);
    assert.equal(await page.evaluate(() => document.cookie), "");

    // Schedule through the form; the audit log shows it.
    const d = new Date(Date.now() + 2 * 86_400_000);
    const local = (n: number) => String(n).padStart(2, "0");
    await page.fill("#link", "https://zoom.us/j/87093163922?pwd=429539");
    await page.fill("#start", `${d.getFullYear()}-${local(d.getMonth() + 1)}-${local(d.getDate())}T19:00`);
    await page.click("#moreopts > summary");
    await page.fill("#slug", "council-ui");
    await page.click("#submitbtn");
    await page.waitForSelector("#formmsg.ok");
    await page.click("#nav-settings");
    await page.click("#t-settings a[href='#audit']");
    await page.waitForSelector("#audit .row:has-text('job.create')");
    const row = await page.textContent("#audit .row:has-text('job.create')") ?? "";
    assert.match(row, /council-ui/);
    assert.match(row, /admin@example\.com/);
    assert.match(row, /zoom meeting 87093163922/);
    assert.doesNotMatch(row, /429539/);
    await page.selectOption("#aaction", "job.create");
    await page.waitForSelector("#audit .row");

    if (await page.locator("#me .usermenu").evaluate((e) => (e as HTMLElement).hidden)) await page.click("#me .userbtn");
    await page.click("#me a:has-text('Sign out')");
    await page.waitForURL(/\/login$/);
    await page.goto(base + "/admin");
    assert.equal(new URL(page.url()).pathname, "/login");
    assert.deepEqual(errors, []);
  });
  it("account page: create an API token (shown once), see it listed, use it, revoke it", async () => {
    await app.accounts.create({ email: "dev@example.com", role: "user", password: "developer password", verified: true });
    const page = await (await browser.newContext()).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) => void d.accept());
    await page.goto(base + "/login?next=/account");
    await page.fill("#email", "dev@example.com");
    await page.fill("#password", "developer password");
    await page.click("#loginform button");
    await page.waitForSelector("#tokens:not([hidden])");
    await page.fill("#tk-label", "archive script");
    await page.selectOption("#tk-exp", "30");
    await page.click("#tokform button");
    await page.waitForSelector("#newtok:not([hidden])");
    const tok = await page.inputValue("#newtokval");
    assert.match(tok, /^mnt_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/);
    await page.waitForSelector("#toklist .tok:has-text('archive script')");
    assert.match(await page.textContent("#toklist") ?? "", /can download.*expires/);
    assert.ok(!(await page.textContent("#toklist") ?? "").includes(tok.slice(13)), "the list never shows the secret");
    const call = async () => (await fetch(base + "/api/v1/me", { headers: { authorization: `Bearer ${tok}` } })).status;
    assert.equal(await call(), 200);
    await page.click("#toklist .tok:has-text('archive script') button");
    await page.waitForSelector("#toklist .tok.off:has-text('revoked')");
    assert.equal(await call(), 401);
    assert.deepEqual(errors, []);
  });
});

describe("public page in Chromium", { skip: skipReason() }, () => {
  let browser: Browser, base: string, app: App, out: string;
  const cleanups: (() => unknown)[] = [];
  before(async () => {
    const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
    out = path.join(tmpDir(hooks), "rec");
    // Chromium drops __Host- cookies on plain http, so sessions need COOKIE_SECURE=0 here (as in the other describes that sign in).
    ({ app, base } = await startApp(hooks, out, { secureCookie: false }));
    fixtures(app, out);
    browser = await chromium.launch();
  });
  after(async () => {
    await browser?.close();
    for (const f of cleanups.reverse()) await f();
  });

  it("home: upcoming and recent meetings show 5 at a time with Previous / Next", async () => {
    const page = await (await browser.newContext()).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // Pad each list to 12 meetings (copies of the real ones) so there is more than a page.
    await page.route("**/api/meetings?*", async (route) => {
      const url = new URL(route.request().url());
      url.searchParams.set("offset", "0");   // the real list is short: always ask for its first page, then pad it
      const res = await route.fetch({ url: url.toString() });
      const d = await res.json() as { meetings: { id?: string; slug?: string; title: string }[]; total?: number };
      url.searchParams.set("offset", new URL(route.request().url()).searchParams.get("offset") ?? "0");
      const base0 = d.meetings.length ? d.meetings : [];
      if (!base0.length) return route.fulfill({ response: res, json: d });
      const all = Array.from({ length: 12 }, (_, i) => ({ ...base0[i % base0.length], title: "m" + String(i + 1).padStart(2, "0") }));
      if (url.searchParams.get("scope") === "past") {
        const off = Number(url.searchParams.get("offset") ?? 0), lim = Number(url.searchParams.get("limit") ?? 25);
        return route.fulfill({ response: res, json: { ...d, meetings: all.slice(off, off + lim), total: 12 } });
      }
      return route.fulfill({ response: res, json: { ...d, meetings: all.map((m) => ({ ...m, stage: "upcoming" })), total: 12 } });
    });
    await page.goto(base + "/");
    for (const [list, pager] of [["#upcoming", "#upager"], ["#past", "#ppager"]]) {
      await page.waitForSelector(`${list} .mcard`);
      const titles = async () => page.$$eval(`${list} .mcard .t`, (els) => els.map((e) => e.textContent));
      assert.deepEqual(await titles(), ["m01", "m02", "m03", "m04", "m05"]);
      assert.match(await page.textContent(pager) ?? "", /1 to 5 of 12/);
      assert.equal(await page.isDisabled(`${pager} button:has-text('Previous')`), true);
      await page.click(`${pager} button:has-text('Next')`);
      await page.waitForSelector(`${list} .mcard .t:has-text('m06')`);
      await page.click(`${pager} button:has-text('Next')`);
      await page.waitForSelector(`${list} .mcard .t:has-text('m11')`);
      assert.deepEqual(await titles(), ["m11", "m12"]);
      assert.equal(await page.isDisabled(`${pager} button:has-text('Next')`), true);
    }
    assert.deepEqual(errors, []);
  });

  it("keeps the municipality through paging, search, sign-in and the trip back from a passage", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.route("**/api/meetings?*", async route => {
      const params = new URL(route.request().url()).searchParams;
      const count = params.has("source") ? 3 : 9;
      const meetings = Array.from({ length: count }, (_, i) => ({
        id: String(i), title: "Meeting " + i, stage: "upcoming", start: "2027-02-02T01:00:00Z",
      }));
      await route.fulfill({ json: { meetings, total: count, sources: ["Langford Council", "Colwood Council"], bodies: [] } });
    });
    await page.route("**/api/search?*", async route => {
      const hits = [1, 2].map(t => ({
        meeting: { id: "council-a", title: "Council", start: "2026-11-24T01:30:00Z" },
        url: "/m/council-a?t=" + t, t, parts: [{ hit: true, text: "housing" }],
      }));
      await route.fulfill({ json: { hits, total: hits.length } });
    });
    await page.goto(base + "/");
    await page.click("#upager button:has-text('Next')");
    await page.click("#chips button:has-text('Langford')");
    await page.waitForSelector("#upcoming .mcard:has-text('Meeting 0')");
    assert.equal(await page.isVisible("#upager"), false);
    assert.equal(await page.isVisible("#ppager"), false);
    assert.equal(await page.locator("#chips :focus").count(), 1);
    assert.equal(await page.locator("#sitenav a:has-text('Search')").evaluate(a => new URL((a as HTMLAnchorElement).href).searchParams.get("source")), "Langford Council");
    assert.ok((await page.locator("#past").boundingBox())!.y < 844);
    // A failure loading the choices must not silently reset the search to all municipalities.
    await page.route("**/api/meetings?scope=past&limit=1", route => route.abort());
    await page.fill(".hsearch input[type=search]", "housing");
    await page.click(".hsearch button");
    await page.waitForSelector("#hits .hit a");
    assert.equal(await page.inputValue("#source"), "Langford Council");
    assert.equal(await page.locator("#hits .hit").count(), 1);
    assert.equal(await page.locator("#hits a.t").count(), 2);
    const results = new URL(page.url());
    assert.equal(await page.locator("#me a").evaluate(a => new URL((a as HTMLAnchorElement).href).searchParams.get("next")), results.pathname + results.search);
    await page.locator("#hits a.t").last().click();
    await page.waitForSelector(".crumbs a:has-text('Back to results')");
    assert.equal(await page.getAttribute(".crumbs a", "href"), results.pathname + results.search);
    await page.close();
  });

  it("home: upcoming, past with filters, recent updates; a meeting's page plays it with its transcript", async () => {
    const page = await (await browser.newContext()).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    const requests: string[] = [];
    page.on("request", (r) => requests.push(new URL(r.url()).pathname));

    await page.goto(base + "/");
    await page.waitForSelector("#past .mcard");
    assert.deepEqual((await page.$$eval("#upcoming .mcard .t", (els) => els.map((e) => e.textContent))).sort(), ["failed-d", "live-e"]);
    assert.equal(await page.isVisible("#livenow"), false);   // "Live now" only shows when a meeting is live
    assert.deepEqual(await page.$$eval("#past .mcard .t", (els) => els.map((e) => e.textContent)), ["council-a"]);
    assert.match(await page.textContent("#past .mcard .mh") ?? "", /video \+ transcript/);
    assert.match(await page.textContent("#sitenav") ?? "", /Meetings.*Search/);
    assert.equal(await page.textContent("#me"), "Sign in");
    assert.match(await page.textContent("#updates") ?? "", /Nothing has changed lately|Announced/);

    // Filters: a search that matches nothing, then clearing it.
    await page.click("#filt summary");
    await page.fill("#f-q", "zzz");
    await page.waitForSelector("#past .empty:has-text('No past meetings match')");
    await page.fill("#f-q", "");
    await page.waitForSelector("#past .mcard");

    // Open the meeting: its page has the player, the transcript and the title.
    await page.click("#past .mcard");
    await page.waitForSelector("#player video");
    assert.equal(new URL(page.url()).pathname, "/m/council-a");
    assert.equal(await page.getAttribute("#player video", "src"), "/media/council-a/council-a.mp4");
    await page.waitForSelector("#player .tline");
    assert.match(await page.textContent("#player .tline") ?? "", /Call to order\./);
    assert.match(await page.title(), /^council-a \(/);

    // An old shared link (/#recording) lands on the meeting's page.
    const old = await page.context().newPage();
    await old.goto(base + "/#council-a");
    await old.waitForURL(base + "/m/council-a");
    await old.waitForSelector("#player video");

    // An upcoming one: the banner and the countdown, no player.
    await page.goto(base + "/m/failed-d");
    await page.waitForSelector("#head .banner");
    assert.match(await page.textContent("#head .banner") ?? "", /Starts in/);
    assert.equal(await page.isHidden("#player"), true);
    // Hidden/unknown meetings are a plain 404, and nothing admin was fetched.
    assert.equal((await page.goto(base + "/m/hidden-b"))?.status(), 404);
    assert.ok(!requests.some((p) => p.startsWith("/api/admin") || p.startsWith("/admin")), requests.join(" "));
    // Media 206s for the fake 100-byte video show up as errors; ignore those, and the 404 page.
    assert.deepEqual(errors.filter((e) => !/media|video|MEDIA_ERR|Failed to load resource/i.test(e)), []);
  });

  it("the share box: permalink, embed code with the chosen options", async () => {
    const page = await (await browser.newContext()).newPage();
    await page.goto(base + "/m/council-a?t=5");
    await page.waitForSelector("#share .sharebox");
    assert.equal(await page.isVisible("#share input[type=text]"), false, "closed until asked for");
    await page.click("#share .sharebox > summary");
    assert.equal(await page.inputValue("#share input[type=text]"), base + "/m/council-a");
    await page.click("#share .embed > summary");
    assert.match(await page.inputValue("#share textarea"), /^<iframe src="http:\/\/127\.0\.0\.1:\d+\/embed\/council-a" width="640" height="360" /);
    await page.check("#share .opt:has-text('transcript') input");
    await page.check("#share .opt:has-text('chapters') input");
    assert.match(await page.inputValue("#share textarea"), /\/embed\/council-a\?transcript=1&amp;chapters=1" width="640" height="640"/);
    assert.equal(await page.isVisible("#share button:has-text('Copy link at current time')"), true);
    // Another name for the same meeting (the capture's folder) lands on the permalink.
    await page.goto(base + "/m/council-a");
    assert.equal(new URL(page.url()).pathname, "/m/council-a");
  });

  it("another site can frame /embed/<slug> and play it; the meeting page can't be framed", async () => {
    // A second origin (another port) standing in for openlangford.ca.
    const other = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<!doctype html><title>host</title><iframe id="e" src="${base}/embed/council-a?transcript=1&title=1" width="640" height="560"></iframe>` +
        `<iframe id="m" src="${base}/m/council-a" width="640" height="300"></iframe>`);
    });
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    try {
      const hostUrl = `http://localhost:${(other.address() as AddressInfo).port}/`;   // localhost vs 127.0.0.1: a different site
      const page = await (await browser.newContext()).newPage();
      await page.goto(hostUrl);
      const frame = page.frames().find((f) => f.url().includes("/embed/council-a"))!;
      await frame.waitForSelector("video");
      assert.equal(await frame.getAttribute("video", "src"), "/media/council-a/council-a.mp4");
      await frame.waitForSelector(".tline");
      assert.match(await frame.textContent(".tline") ?? "", /Call to order\./);
      assert.equal(await frame.textContent(".tbar a"), "council-a");
      assert.equal(await frame.getAttribute(".tbar a", "target"), "_blank");
      // The meeting page refuses to be framed: its frame never gets the page.
      const blocked = page.frames().find((f) => f.url().includes("/m/council-a"));
      assert.ok(!blocked || (await blocked.$("#head")) === null, "the meeting page rendered inside another site's frame");
    } finally {
      await new Promise<void>((r) => { other.closeAllConnections(); other.close(() => r()); });
    }
  });
  it("search: the home page's box, highlighted passages, a link at the second", async () => {
    const page = await (await browser.newContext()).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "/");
    await page.fill(".hsearch input", "call to order");
    await page.press(".hsearch input", "Enter");
    await page.waitForURL(/\/search\?q=call\+to\+order/);
    await page.waitForSelector("#hits .hit");
    assert.match(await page.textContent("#summary") ?? "", /1 passage for call to order/);
    assert.equal(await page.inputValue("#q"), "call to order");
    assert.deepEqual(await page.$$eval("#hits .hit mark", (els) => els.map((e) => e.textContent?.toLowerCase())), ["call", "to", "order"]);
    assert.equal(await page.getAttribute("#hits .hit a.t", "href"), "/m/council-a?t=1");
    assert.match(await page.textContent("#hits .hit a.t .m") ?? "", /at 0:01/);
    await page.fill("#q", "nonexistentword");
    await page.press("#q", "Enter");
    await page.waitForSelector("#hits .empty");
    assert.match(await page.textContent("#summary") ?? "", /Nothing found for nonexistentword/);
    // A search is a link: it works from a fresh load with the filter in the URL.
    await page.goto(base + "/search?q=order&body=Nope");
    await page.waitForSelector("#hits .empty");
    assert.deepEqual(errors, []);
  });
  /** Naming a line makes its person: clear them so the next test starts with nobody taught. */
  const noVoices = () => { for (const p of app.voices.list()) app.voices.removePerson(p.id); };
  async function signInTo(email: string, password: string, next: string) {
    await app.accounts.create({ email, role: "admin", password, verified: true });
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage();
    page.on("dialog", (dlg) => void dlg.accept());
    await page.goto(base + "/login?next=" + next);
    await page.fill("#email", email);
    await page.fill("#password", password);
    await page.click("#loginform button");
    await page.waitForURL(base + next);
    return page;
  }
  it("an admin selects several lines and names them, or replaces their words with one line; the public sees both", async () => {
    const d = path.join(out, "council-a");
    for (const f of ["speaker-names.json", "speaker-lines.json", "transcript-edits.json"]) rmSync(path.join(d, f), { force: true });
    writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify({ segments: [
      { start: 1, end: 2, text: "Mayor Goodmanson.", label: "Speaker 1" }, { start: 3, end: 4, text: "Mayor Goodmanson.", label: "Speaker 2" },
      { start: 5, end: 6, text: "Mayor Goodmanson.", label: "Speaker 2" }, { start: 10, end: 14, text: "Call to order.", label: "Speaker 3" },
      { start: 20, end: 24, text: "Roll call.", label: "Speaker 3" }, { start: 30, end: 34, text: "Quorum is present.", label: "Speaker 4" }] }));
    const errors: string[] = [];
    const pub = await (await browser.newContext()).newPage();
    pub.on("pageerror", (e) => errors.push(e.message));
    await pub.goto(base + "/m/council-a");
    await pub.waitForSelector("#player .tline .tw");
    await pub.waitForTimeout(400);
    assert.equal(await pub.locator(".tlist.pickable, .selbar").count(), 0);                                    // not for the public

    const page = await signInTo("bulkchair@example.com", "chair password 52", "/m/council-a");
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "/m/council-a");
    await page.waitForSelector(".tw.editable");
    await page.waitForSelector(".tlist.pickable");
    assert.equal(await page.locator(".tsel, .seltoggle").count(), 0);                                           // selection is the list itself: no toggle, no checkboxes
    assert.equal(await page.locator(".selbar.idle").count(), 1);   // the bar is always there, idle until something is selected
    const rowsPicked = async () => (await page.locator(".tline").evaluateAll((r) => r.map((x, i) => (x.classList.contains("picked") ? i + 1 : 0)).filter(Boolean)));
    // A click selects one line (it does not play or rename); another plain click moves the selection.
    await page.click(".tline:nth-child(1) .tx");
    assert.deepEqual(await rowsPicked(), [1]);
    await page.click(".tline:nth-child(2) .tx");
    assert.deepEqual(await rowsPicked(), [2]);
    // Shift-click: from the first selection (the last plain click) to this one.
    await page.click(".tline:nth-child(1) .tx");
    await page.click(".tline:nth-child(3) .tx", { modifiers: ["Shift"] });
    assert.deepEqual(await rowsPicked(), [1, 2, 3]);
    assert.match(await page.textContent(".selcount") ?? "", /^3 lines selected/);
    assert.equal(await page.locator(".selbar:not(.idle)").count(), 1);
    // Ctrl-click adds and removes single lines until a plain click starts over.
    await page.click(".tline:nth-child(5) .tx", { modifiers: ["ControlOrMeta"] });
    assert.deepEqual(await rowsPicked(), [1, 2, 3, 5]);
    await page.click(".tline:nth-child(2) .tx", { modifiers: ["ControlOrMeta"] });
    assert.deepEqual(await rowsPicked(), [1, 3, 5]);
    await page.click(".tline:nth-child(6) .tx");
    assert.deepEqual(await rowsPicked(), [6]);
    // A selected line has its own background, not the playing line's.
    const bg = await page.locator(".tline.picked").evaluate((e) => getComputedStyle(e).backgroundColor);
    assert.notEqual(bg, "rgba(0, 0, 0, 0)");
    // Esc clears; the bar goes.
    await page.keyboard.press("Escape");
    assert.deepEqual(await rowsPicked(), []);
    assert.equal(await page.locator(".selbar.idle").count(), 1);
    // A line that shows no name (it repeats the speaker above it) still opens the name box when its speaker column is clicked.
    assert.equal(await page.locator(".tline:nth-child(3).same").count(), 1);
    await page.click(".tline:nth-child(3) .tw");
    assert.equal(await page.locator(".tline:nth-child(3) .tw .spkedit").isVisible(), true);
    await page.press(".tline:nth-child(3) .tw .spkedit", "Escape");
    assert.deepEqual(await rowsPicked(), []);                                                                  // that click didn't select the line
    await page.click(".tline:nth-child(1) .tx");
    await page.click(".tline:nth-child(3) .tx", { modifiers: ["Shift"] });
    await page.fill(".selbar input[aria-label='Speaker name for the selected lines']", "Crowd");
    await page.click(".selbar button:has-text('Set speaker')");
    await page.waitForSelector(".sstatus.ok");
    assert.match(await page.textContent(".sstatus") ?? "", /3 lines are now Crowd/);
    assert.deepEqual((await page.locator(".tline .tw").allTextContents()).slice(0, 4), ["Crowd", "Crowd", "Crowd", "Speaker 3"]);
    assert.equal((await pub.goto(base + "/m/council-a"), await pub.waitForSelector("#player .tline .tw"), (await pub.locator("#player .tline .tw").first().textContent())), "Crowd");
    // Replace the three with one line (a prompt to confirm is accepted); the page reloads with it.
    await page.click(".selbar button:has-text('Clear selection')");
    await page.click(".tline:nth-child(1) .tx");
    await page.click(".tline:nth-child(3) .tx", { modifiers: ["Shift"] });
    await page.fill(".selbar input[aria-label='Words for the selected lines']", "[crowd chatter]");
    await Promise.all([page.waitForNavigation(), page.click(".selbar button:has-text('Replace with one line')")]);
    await page.waitForSelector(".tw.editable");
    assert.deepEqual(await page.locator(".tline .tx").allTextContents(), ["[crowd chatter]", "Call to order.", "Roll call.", "Quorum is present."]);
    // Renaming still hits the right line after lines were left out (the editor's rows and the page's rows line up).
    await page.click(".tline:nth-child(4) .tw");
    await page.fill(".tline .tw .spkedit", "Clerk");
    await page.press(".tline .tw .spkedit", "Enter");
    await page.waitForSelector(".sstatus.ok");
    assert.deepEqual(await page.locator(".tline .tw").allTextContents(), ["Crowd", "Speaker 3", "Speaker 3", "Clerk"]);
    // The public page has it.
    await pub.goto(base + "/m/council-a");
    await pub.waitForSelector("#player .tline .tw");
    assert.deepEqual(await pub.locator("#player .tline .tx").allTextContents(), ["[crowd chatter]", "Call to order.", "Roll call.", "Quorum is present."]);
    // Restore the original lines.
    await page.click(".tline:nth-child(1) .tx");
    await Promise.all([page.waitForNavigation(), page.click(".selbar button:has-text('Restore original words')")]);
    await page.waitForSelector(".tw.editable");
    assert.equal(await page.locator(".tline").count(), 6);
    assert.deepEqual(errors, []);
    noVoices();
    for (const f of ["speaker-names.json", "speaker-lines.json", "transcript-edits.json"]) rmSync(path.join(d, f), { force: true });   // the next test shares this folder
  });
  it("every kind of line can be selected: named, unnamed, repeating the speaker above, Zoom-named, and with no speaker", async () => {
    const d = path.join(out, "council-a");
    for (const f of ["speaker-names.json", "speaker-lines.json", "transcript-edits.json"]) rmSync(path.join(d, f), { force: true });
    writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify({ segments: [
      { start: 1, end: 4, text: "One.", label: "Speaker 1" }, { start: 5, end: 8, text: "Two.", label: "Speaker 1" }, { start: 9, end: 12, text: "Three.", label: "Speaker 2" },
      { start: 13, end: 16, text: "Four.", zoom_speaker: "Eric McNiece" }, { start: 17, end: 20, text: "Five." }, { start: 21, end: 24, text: "Six.", label: "Speaker 3" }] }));
    writeFileSync(path.join(d, "speaker-names.json"), JSON.stringify({ names: { "Speaker 1": "Pat Chair" } }));
    const page = await signInTo("selectall@example.com", "chair password 82", "/m/council-a");
    await page.waitForSelector(".tlist.pickable");
    const rowsPicked = async () => (await page.locator(".tline").evaluateAll((r) => r.map((x, i) => (x.classList.contains("picked") ? i + 1 : 0)).filter(Boolean)));
    for (let i = 1; i <= 6; i++) {
      await page.click(`.tline:nth-child(${i}) .tx`);
      assert.deepEqual(await rowsPicked(), [i], `row ${i} by its words`);
    }
    await page.click(".tline:nth-child(1) .tx");
    await page.click(".tline:nth-child(6) .tx", { modifiers: ["Shift"] });
    assert.deepEqual(await rowsPicked(), [1, 2, 3, 4, 5, 6]);
    await page.keyboard.press("Escape");
    // Shift- and Ctrl-clicks select from the speaker and time columns too (a plain click there renames / plays).
    await page.click(".tline:nth-child(1) .tx");
    await page.click(".tline:nth-child(3) .tw", { modifiers: ["Shift"] });
    assert.deepEqual(await rowsPicked(), [1, 2, 3]);
    await page.click(".tline:nth-child(5) .tt", { modifiers: ["ControlOrMeta"] });
    assert.deepEqual(await rowsPicked(), [1, 2, 3, 5]);
    await page.click(".tline:nth-child(4) .tw", { modifiers: ["ControlOrMeta"] });
    assert.deepEqual(await rowsPicked(), [1, 2, 3, 4, 5]);
    await page.keyboard.press("Escape");
    await page.click(".tline:nth-child(1) .tw");                                                              // plain: renames, doesn't select
    assert.equal(await page.locator(".tline:nth-child(1) .spkedit").isVisible(), true);
    assert.deepEqual(await rowsPicked(), []);
    await page.press(".tline:nth-child(1) .spkedit", "Escape");
    // The time column is a target too (a gap of text beside it), and the whole row width.
    for (let i = 1; i <= 6; i++) {
      const box = (await page.locator(`.tline:nth-child(${i})`).boundingBox())!;
      await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
      assert.deepEqual(await rowsPicked(), [i], `row ${i} at its right edge`);
    }
    noVoices();
    for (const f of ["speaker-names.json", "speaker-lines.json", "transcript-edits.json"]) rmSync(path.join(d, f), { force: true });
  });
  it("the training page lists the clips named lines made, filters them, and removes one", async () => {
    noVoices();
    const d = path.join(out, "council-a");
    for (const f of ["speaker-names.json", "speaker-lines.json", "transcript-edits.json"]) rmSync(path.join(d, f), { force: true });
    writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify({ segments: [
      { start: 10, end: 22, text: "Call to order.", label: "Speaker 1" }, { start: 60, end: 80, text: "Second item.", label: "Speaker 2" }] }));
    const errors: string[] = [];
    const page = await signInTo("trainchair@example.com", "chair password 72", "/admin/training");
    page.on("pageerror", (e) => errors.push(e.message));
    await page.waitForSelector("#list .empty");
    for (const [start, name] of [[10, "Pat Trainee"], [60, "Sam Trainee"]] as const) {
      const r = await page.evaluate(async ([st, nm]) => (await fetch("/api/admin/recordings/council-a/lines/speaker", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ starts: [st], name: nm }) })).status, [start, name] as [number, string]);
      assert.equal(r, 200);
    }
    await page.reload();
    await page.waitForSelector(".clip");
    assert.equal(await page.locator(".clip").count(), 2);
    assert.match(await page.textContent(".clip:has-text('Pat Trainee')") ?? "", /Call to order\./);
    assert.match(await page.textContent(".clip:has-text('Pat Trainee') .where") ?? "", /0:10 to 0:22/);
    assert.equal(await page.locator(".clip button.playbtn").count(), 2);
    // Filter by speaker, meeting and date.
    await page.fill("#f-speaker", "sam");
    await page.waitForSelector(".clip:has-text('Pat Trainee')", { state: "detached" });
    assert.match(await page.textContent(".clip") ?? "", /Sam Trainee/);
    await page.fill("#f-speaker", "");
    await page.fill("#f-meeting", "no such meeting");
    await page.waitForSelector("#list .empty:has-text('No clips match these filters')");
    await page.fill("#f-meeting", "council-a");
    await page.waitForSelector(".clip:has-text('Pat Trainee')");
    await page.waitForSelector(".clip:has-text('Sam Trainee')");
    await page.fill("#f-from", "2999-01-01");
    await page.waitForSelector("#list .empty");
    await page.click("#f-clear");
    await page.waitForSelector(".clip:has-text('Pat Trainee')");
    await page.waitForSelector(".clip:has-text('Sam Trainee')");
    // Remove both (the confirm is accepted).
    await page.click(".clip:has-text('Pat Trainee') button:has-text('Remove')");
    await page.waitForSelector(".clip:has-text('Pat Trainee')", { state: "detached" });
    await page.click(".clip:has-text('Sam Trainee') button:has-text('Remove')");
    await page.waitForSelector("#list .empty");
    assert.deepEqual(errors, []);
    for (const f of ["speaker-names.json", "speaker-lines.json", "transcript-edits.json"]) rmSync(path.join(d, f), { force: true });
  });
  it("a name found automatically is starred for everyone; an admin reviews it above the transcript", async () => {
    const d = path.join(out, "council-a");
    for (const f of ["speaker-names.json", "speaker-lines.json", "transcript-edits.json"]) rmSync(path.join(d, f), { force: true });
    writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify({ segments: [
      { start: 1, end: 5, text: "Call to order.", label: "Speaker 1" }, { start: 6, end: 9, text: "Roll call.", label: "Speaker 2" },
      { start: 10, end: 14, text: "Quorum is present.", label: "Speaker 1" }, { start: 20, end: 22, text: "Thank you." }] }));   // the last has no speaker at all
    writeFileSync(path.join(d, "speaker-auto.json"), JSON.stringify({ names: { "Speaker 1": { name: "Marie Watmo", score: 0.93, at: "2026-12-04T00:00:00Z" } }, rejected: {} }));
    const errors: string[] = [];
    const pub = await (await browser.newContext()).newPage();
    pub.on("pageerror", (e) => errors.push(e.message));
    await pub.goto(base + "/m/council-a");
    await pub.waitForSelector("#player .tline .tw");
    assert.deepEqual(await pub.locator("#player .tline .tw").allTextContents(), ["Marie Watmo", "Speaker 2", "Marie Watmo", ""]);
    // A line with no speaker keeps the speaker column empty: its words stay in the words column (they once slid into the narrow speaker column).
    const xs = await pub.locator("#player .tline .tx").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
    assert.equal(new Set(xs).size, 1, JSON.stringify(xs));
    assert.equal(await pub.locator("#player .tline .tw.auto").count(), 2);                                       // the star is a style on these names
    assert.match(await pub.textContent("#player .transcript") ?? "", /matched automatically/);
    assert.equal(await pub.locator(".autostrip:visible").count(), 0);                                             // only admins review

    const page = await signInTo("autochair@example.com", "chair password 62", "/m/council-a");
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "/m/council-a");
    await page.waitForSelector(".autostrip:visible");
    assert.match(await page.textContent(".autostrip") ?? "", /Speaker 1 → Marie Watmo \(93% match, 2 lines\)/);
    assert.equal(await page.locator(".tline .tw.auto").count(), 2);
    assert.match(await page.locator(".tline .tw.auto").first().evaluate((e) => getComputedStyle(e, "::after").content), /\u2731/);
    // The line with no speaker can be given one by clicking its empty speaker column.
    await page.click(".tline:nth-child(4) .tw");
    await page.fill(".tline .tw .spkedit", "Clerk");
    await page.press(".tline .tw .spkedit", "Enter");
    await page.waitForSelector(".sstatus:text-matches('This line is now Clerk')");
    assert.deepEqual(await page.locator(".tline .tw").allTextContents(), ["Marie Watmo", "Speaker 2", "Marie Watmo", "Clerk"]);
    await page.click(".autostrip button:has-text('Confirm')");
    await page.waitForSelector(".sstatus.ok");
    assert.equal(await page.locator(".tline .tw.auto").count(), 0);
    assert.equal(await page.locator(".autostrip:visible").count(), 0);
    assert.deepEqual(await page.locator(".tline .tw").allTextContents(), ["Marie Watmo", "Speaker 2", "Marie Watmo", "Clerk"]);
    await pub.goto(base + "/m/council-a");
    await pub.waitForSelector("#player .tline .tw");
    assert.equal(await pub.locator("#player .tline .tw.auto").count(), 0);                                       // confirmed: no star
    assert.deepEqual(errors, []);
    for (const f of ["speaker-names.json", "speaker-auto.json", "speaker-lines.json"]) rmSync(path.join(d, f), { force: true });
  });
  it("speakers are renamed in the transcript by an admin (and only an admin); the public page shows the names", async () => {
    const d = path.join(out, "council-a");
    for (const f of ["speaker-names.json", "speaker-lines.json", "transcript-edits.json"]) rmSync(path.join(d, f), { force: true });
    writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify({ segments: [
      { start: 1, end: 5, text: "Call to order.", label: "Speaker 1" }, { start: 6, end: 9, text: "Roll call.", label: "Speaker 1" },
      { start: 10, end: 14, text: "Quorum is present.", label: "Speaker 2" }] }));
    const errors: string[] = [];
    // The public gets the plain transcript: no editable names, no pane.
    const pub = await (await browser.newContext()).newPage();
    pub.on("pageerror", (e) => errors.push(e.message));
    await pub.goto(base + "/m/council-a");
    await pub.waitForSelector("#player .tline .tw");
    await pub.waitForTimeout(400);
    assert.equal(await pub.locator(".tw.editable").count(), 0);
    assert.equal(await pub.locator(".spkpane").count(), 0);
    assert.equal(await pub.locator("#player .tline button.tt").count(), 3);                                   // the times are real buttons

    const page = await signInTo("chair@example.com", "chair password 12", "/m/council-a");
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "/m/council-a");
    await page.waitForSelector(".tw.editable");
    assert.equal(await page.locator(".tw.editable").count(), 3);
    // Click a name, type a new one, Enter: every line of that voice takes it.
    await page.click(".tline:nth-child(1) .tw");
    await page.fill(".tline .tw .spkedit", "Marie Watmo");
    await page.press(".tline .tw .spkedit", "Enter");
    await page.click(".spkchoose button:has-text('All 2 lines of Speaker 1')");                               // a voice with several lines asks: this line, or all of them
    await page.waitForSelector(".sstatus.ok");
    assert.match(await page.textContent(".sstatus") ?? "", /Speaker 1 is now Marie Watmo \(2 lines\)/);
    assert.deepEqual(await page.locator(".tline .tw").allTextContents(), ["Marie Watmo", "Marie Watmo", "Speaker 2"]);
    // Escape leaves it alone; an unchanged name saves nothing.
    await page.click(".tline:nth-child(3) .tw");
    await page.fill(".tline .tw .spkedit", "Nobody");
    await page.press(".tline .tw .spkedit", "Escape");
    assert.equal(await page.textContent(".tline:nth-child(3) .tw"), "Speaker 2");
    // A typo is reviewed in the pane: the two names look alike.
    await page.click(".tline:nth-child(3) .tw");
    await page.fill(".tline .tw .spkedit", "Marie Watmoo");
    await page.press(".tline .tw .spkedit", "Enter");
    await page.waitForSelector(".sstatus:text-matches('Marie Watmoo')");
    await page.click(".spkpane > summary");
    await page.waitForSelector(".spkpane .chip.warn");
    assert.match(await page.textContent(".spkpane") ?? "", /Similar names: Marie Watmo, Marie Watmoo/);
    assert.equal(await page.locator(".spkpane .spkrow").count(), 2);
    // Fix it from the pane: the same name merges the voices, and the lines follow.
    await page.fill(".spkpane input[aria-label='Name for Speaker 2']", "Marie Watmo");
    await page.press(".spkpane input[aria-label='Name for Speaker 2']", "Enter");
    await page.waitForSelector(".sstatus:text-matches('Speaker 2 is now Marie Watmo ')");
    assert.deepEqual(await page.locator(".tline .tw").allTextContents(), ["Marie Watmo", "Marie Watmo", "Marie Watmo"]);
    assert.equal(await page.locator(".spkpane .chip.warn").count(), 0);
    assert.match(await page.textContent(".spkpane .chips") ?? "", /Marie Watmo \(2 voices merged\) · 3 lines/);
    // The public page shows the names (and says they were added by hand).
    await pub.goto(base + "/m/council-a");
    await pub.waitForSelector("#player .tline .tw");
    assert.equal(await pub.textContent("#player .tline .tw"), "Marie Watmo");
    assert.match(await pub.textContent("#player .transcript") ?? "", /Some speaker names were added by hand/);
    // The same editor is under Play on the admin page.
    const adm = await signInTo("chair2@example.com", "chair password 22", "/admin");
    await adm.click("#nav-meetings");
    await adm.click("#meeting-nav a:has-text('Recordings')");
    await adm.click("#recs .row:has-text('council-a') button:has-text('Play')");
    await adm.waitForSelector("#player .tw.editable");
    assert.equal(await adm.locator("#recs button:has-text('Speakers')").count(), 0);                       // the old section is gone
    assert.deepEqual(errors, []);
  });
  it("an admin can name just one line: the voice's other lines and earlier corrections stay as they were", async () => {
    const d = path.join(out, "council-a");
    rmSync(path.join(d, "speaker-names.json"), { force: true });
    rmSync(path.join(d, "speaker-lines.json"), { force: true });
    writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify({ segments: [
      { start: 1, end: 5, text: "Call to order.", label: "Speaker 1" }, { start: 6, end: 9, text: "Roll call.", label: "Speaker 1" },
      { start: 10, end: 14, text: "Quorum is present.", label: "Speaker 1" }] }));
    const errors: string[] = [];
    const page = await signInTo("chair3@example.com", "chair password 32", "/m/council-a");
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "/m/council-a");
    await page.waitForSelector(".tw.editable");
    // Line 1 is really somebody else: name just that line. The other two keep the voice's label.
    await page.click(".tline:nth-child(1) .tw");
    await page.fill(".tline .tw .spkedit", "Tanya Sunshine (caller)");
    await page.press(".tline .tw .spkedit", "Enter");
    await page.click(".spkchoose button:has-text('Just this line')");
    await page.waitForSelector(".sstatus:text-matches('This line is now Tanya')");
    assert.deepEqual(await page.locator(".tline .tw").allTextContents(), ["Tanya Sunshine (caller)", "Speaker 1", "Speaker 1"]);
    // Naming line 2 on its own must not change line 1 (the reported bug).
    await page.click(".tline:nth-child(2) .tw");
    await page.fill(".tline .tw .spkedit", "Clr. Dunnett");
    await page.press(".tline .tw .spkedit", "Enter");
    await page.click(".spkchoose button:has-text('Just this line')");
    await page.waitForSelector(".sstatus:text-matches('This line is now Clr')");
    assert.deepEqual(await page.locator(".tline .tw").allTextContents(), ["Tanya Sunshine (caller)", "Clr. Dunnett", "Speaker 1"]);
    // The pane lists them and offers to teach from them; clearing a line's name returns it to its voice.
    await page.click(".spkpane > summary");
    assert.match(await page.textContent(".spklines") ?? "", /Tanya Sunshine \(caller\) · 1 line/);
    await page.click(".tline:nth-child(1) .tw");
    await page.fill(".tline .tw .spkedit", "");
    await page.press(".tline .tw .spkedit", "Enter");
    await page.waitForSelector(".sstatus:text-matches('follows its voice')");
    assert.deepEqual(await page.locator(".tline .tw").allTextContents(), ["Speaker 1", "Clr. Dunnett", "Speaker 1"]);
    // The public page shows each line's own name.
    const pub = await (await browser.newContext()).newPage();
    await pub.goto(base + "/m/council-a");
    await pub.waitForSelector("#player .tline .tw");
    assert.deepEqual(await pub.locator("#player .tline .tw").allTextContents(), ["Speaker 1", "Clr. Dunnett", "Speaker 1"]);
    assert.deepEqual(errors, []);
  });
  it("an admin on the internet-facing address (no /api/admin there) gets the plain transcript and a note, not an error", async () => {
    const d = path.join(out, "council-a");
    rmSync(path.join(d, "speaker-names.json"), { force: true });
    writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify({ segments: [{ start: 1, end: 5, text: "Call to order.", label: "Speaker 1" }] }));
    const page = await signInTo("remote@example.com", "remote password 12", "/m/council-a");
    // What the public ingress does with /api/admin: Traefik's own plain-text 404.
    await page.route("**/api/admin/**", (route) => route.fulfill({ status: 404, contentType: "text/plain; charset=utf-8", body: "404 page not found" }));
    await page.goto(base + "/m/council-a");
    await page.waitForSelector("#player .tline .tw");
    await page.waitForSelector(".spkhost .hint");
    assert.match(await page.textContent(".spkhost") ?? "", /admin pages are not reachable from this address/);
    assert.equal(await page.locator(".tw.editable").count(), 0);
    assert.equal(await page.locator(".spkpane").count(), 0);
    assert.equal(await page.locator(".sstatus.err").count(), 0);
    assert.equal(await page.textContent(".sstatus"), "");
  });
  it("a reader reports a transcript line; an admin corrects it on the reports page and the page shows the new words", async () => {
    const d = path.join(out, "council-a");
    rmSync(path.join(d, "speaker-names.json"), { force: true });
    rmSync(path.join(d, "transcript-edits.json"), { force: true });
    writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify({ segments: [
      { start: 1, end: 4, text: "Call to order.", label: "Speaker 1" }, { start: 5, end: 8, text: "Role call.", label: "Speaker 1" }, { start: 9, end: 12, text: "Quorum is present.", label: "Speaker 2" }] }));
    const errors: string[] = [];
    const pub = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    pub.on("pageerror", (e) => errors.push(e.message));
    await pub.goto(base + "/m/council-a");
    await pub.waitForSelector(".tline .flagbtn");
    assert.equal(await pub.locator(".flagbtn").count(), 3);
    await pub.hover(".tline:nth-child(2)");
    await pub.click(".tline:nth-child(2) .flagbtn");
    await pub.waitForSelector(".flagform select");
    assert.equal(await pub.locator(".flagform").count(), 1);
    // A reason is needed, and "something else" needs words.
    await pub.click(".flagform button:has-text('Send report')");
    assert.match(await pub.textContent(".flagform .msg") ?? "", /Choose what is wrong/);
    await pub.selectOption(".flagform select", "other");
    await pub.click(".flagform button:has-text('Send report')");
    assert.match(await pub.textContent(".flagform .msg") ?? "", /Please say what is wrong/);
    assert.deepEqual(await pub.locator(".flagform select option").allTextContents(),
      ["What is wrong with this line?", "Incorrect speaker", "Incorrect transcription", "Out of sync with the video", "Private or sensitive information", "Offensive or inappropriate", "Something else"]);
    await pub.selectOption(".flagform select", "transcription");
    await pub.fill(".flagform textarea", "It says role, it should be roll.");
    await pub.click(".flagform button:has-text('Send report')");
    await pub.waitForSelector(".flagform .msg.ok");
    assert.match(await pub.textContent(".flagform") ?? "", /Thank you/);
    assert.equal(await pub.textContent(".tline:nth-child(2) .flagbtn"), "Reported");
    assert.equal(await pub.isDisabled(".tline:nth-child(2) .flagbtn"), true);
    // Searching the transcript still marks the words with the report buttons in the lines.
    await pub.fill(".thead input", "quorum");
    assert.equal((await pub.textContent(".scount"))?.trim(), "1 of 1 match");
    assert.equal(await pub.locator(".tline .flagbtn").count(), 3);
    // An embed has no report buttons.
    await pub.goto(base + "/embed/council-a?transcript=1");
    await pub.waitForSelector(".tline");
    assert.equal(await pub.locator(".flagbtn").count(), 0);

    // The admin sees it on the reports page (the tab has a count), and corrects the words.
    const adm = await signInTo("reviewer@example.com", "reviewer password 1", "/admin/flags");
    adm.on("pageerror", (e) => errors.push(e.message));
    await adm.waitForSelector(".card");
    assert.match(await adm.textContent(".card") ?? "", /Role call\./);
    assert.match(await adm.textContent(".card") ?? "", /Incorrect transcription/);
    assert.match(await adm.textContent(".card") ?? "", /it should be roll/);
    assert.equal((await adm.textContent("#b-flags"))?.trim(), "1");
    await adm.click(".card button:has-text('Correct the words')");
    await adm.fill(".card textarea", "Roll call.");
    await adm.click(".card button:has-text('Save the correction')");
    await adm.waitForSelector(".empty:has-text('Nothing to review')");
    await adm.selectOption("#f-status", "resolved");
    await adm.waitForSelector(".card .done:has-text('Corrected')");
    // The reader's page shows the corrected words (and no word of the report).
    await pub.goto(base + "/m/council-a");
    await pub.waitForSelector(".tline");
    assert.equal(await pub.textContent(".tline:nth-child(2) .tx"), "Roll call.");
    assert.doesNotMatch(await pub.content(), /it should be roll/);
    assert.deepEqual(errors, []);
  });
  it("a reader suggests a name for an unnamed voice; an admin accepts it and the name shows on the page", async () => {
    const d = path.join(out, "council-a");
    rmSync(path.join(d, "speaker-names.json"), { force: true });
    rmSync(path.join(d, "transcript-edits.json"), { force: true });
    writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify({ segments: [
      { start: 1, end: 4, text: "Call to order.", label: "Speaker 1" }, { start: 5, end: 8, text: "Thank you, Mayor.", label: "Councillor Reid" }, { start: 9, end: 12, text: "Quorum is present.", label: "Speaker 2" }] }));
    const errors: string[] = [];
    const pub = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    pub.on("pageerror", (e) => errors.push(e.message));
    await pub.goto(base + "/m/council-a");
    await pub.waitForSelector(".tline .suggestbtn");
    assert.equal(await pub.locator(".suggestbtn").count(), 2);                                      // the two "Speaker N" lines; a named voice has none
    assert.equal(await pub.locator(".tline:nth-child(2) .suggestbtn").count(), 0);
    await pub.hover(".tline:nth-child(3)");
    await pub.click(".tline:nth-child(3) .suggestbtn");
    await pub.click(".flagform button:has-text('Send suggestion')");
    assert.match(await pub.textContent(".flagform .msg") ?? "", /Please type a name/);
    await pub.fill(".flagform input[aria-label='Their name']", "Marie Watmo");
    await pub.fill(".flagform input[aria-label='How do you know?']", "She chairs the committee.");
    await pub.click(".flagform button:has-text('Send suggestion')");
    await pub.waitForSelector(".flagform .msg.ok");
    assert.match(await pub.textContent(".flagform") ?? "", /Thank you/);
    assert.equal(await pub.textContent(".tline:nth-child(3) .suggestbtn"), "Suggested");
    assert.doesNotMatch(await pub.textContent(".tline:nth-child(3) .tw") ?? "", /Marie/);       // not shown until an admin accepts it

    const adm = await signInTo("namer@example.com", "namer password 12", "/admin/flags");
    adm.on("pageerror", (e) => errors.push(e.message));
    await adm.waitForSelector("#sugsec .card");
    assert.match(await adm.textContent("#sugsec .card") ?? "", /Speaker 2/);
    assert.match(await adm.textContent("#sugsec .card") ?? "", /Quorum is present/);
    assert.match(await adm.textContent("#sugsec .card") ?? "", /1 reader says/);
    assert.match(await adm.textContent("#sugsec .card") ?? "", /She chairs the committee/);
    assert.equal((await adm.textContent("#b-flags"))?.trim(), "1");
    await adm.fill("#sugsec .card input[aria-label='Name to use']", "Marie Watmo-Lee");
    await adm.click("#sugsec .card button:has-text('Accept this name')");
    await adm.waitForSelector("#sugsec", { state: "hidden" });
    await pub.goto(base + "/m/council-a");
    await pub.waitForSelector(".tline");
    assert.deepEqual(await pub.locator(".tline .tw").allTextContents().then((l) => l.map((x) => x.replace(/Who is this\?|Suggested|Report/g, "").trim())), ["Speaker 1", "Councillor Reid", "Marie Watmo-Lee"]);
    assert.deepEqual(errors, []);
  });
  it("an admin teaches a voice from the pane: a suggestion from a taught person, then a new person learned from the voice's turns", async () => {
    noVoices();   // earlier tests named lines, which made people
    const d = path.join(out, "council-a");
    writeFileSync(path.join(d, "council-a.transcript.json"), JSON.stringify({ diarization: { labels: { SPEAKER_00: "Speaker 1" } }, segments: [{ start: 1, end: 11, text: "Call to order.", label: "Speaker 1", speaker: "SPEAKER_00" }] }));
    writeFileSync(path.join(d, "council-a.embeddings.json"), JSON.stringify({ embeddings: { SPEAKER_00: [1, 0.1, 0, 0] } }));
    rmSync(path.join(d, "speaker-names.json"), { force: true });
    const smith = app.voices.person("council", "Mayor Smith");
    const s = app.voices.addSample(smith.id, "council-a", 20, 50, null);
    mkdirSync(path.join(out, ".voices", "done"), { recursive: true });
    writeFileSync(path.join(out, ".voices", "done", `${s.id}.json`), JSON.stringify({ id: s.id, embedding: [1, 0.12, 0, 0], speech_s: 20 }));
    app.voices.ingest();
    const errors: string[] = [];
    const page = await signInTo("teacher@example.com", "teacher password 1", "/m/council-a");
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "/m/council-a");
    await page.waitForSelector(".spkpane");
    await page.click(".spkpane > summary");
    await page.waitForSelector(".spkpane button:has-text('Use Mayor Smith')");
    assert.match(await page.textContent(".spkpane") ?? "", /Sounds like Mayor Smith \(\d+%\)/);
    // The name box in the transcript offers the taught people while typing.
    await page.click(".tline:nth-child(1) .tw");
    assert.ok((await page.locator("datalist option").allTextContents().then((l) => l.length || 0)) >= 0);
    assert.deepEqual(await page.locator("datalist option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value)), ["Mayor Smith"]);
    await page.press(".tline .tw .spkedit", "Escape");
    await page.click(".spkpane button:has-text('Use Mayor Smith')");
    await page.waitForSelector(".sstatus:text-matches('Speaker 1 is now Mayor Smith')");
    assert.equal(await page.inputValue(".spkpane input[aria-label='Name for Speaker 1']"), "Mayor Smith");
    // Teach the voice under another name: its one long turn becomes a sample, waiting for the transcriber.
    await page.fill(".spkpane input[aria-label='Name for Speaker 1']", "Councillor Lee");
    await page.click(".spkpane button:has-text('Teach this voice')");
    await page.waitForSelector(".spkrow .msg.ok");
    assert.match(await page.textContent(".spkrow .msg.ok") ?? "", /Learning 1 clip\(s\) of Councillor Lee/);
    await page.click(".spkpane summary:has-text('Taught voices for council')");
    await page.waitForSelector(".spkroster :text('Councillor Lee')");
    assert.match(await page.textContent(".spkroster") ?? "", /Councillor Lee . 0 of 1 samples ready[\s\S]*waiting for the transcriber/);
    // A clip by its times, for a voice the transcriber got wrong.
    await page.fill(".spkpane input[aria-label='Person to teach']", "Mayor Smith");
    await page.fill(".spkpane input[aria-label='Clip starts at']", "1:00");
    await page.fill(".spkpane input[aria-label='Clip ends at']", "1:20");
    await page.click(".spkpane button:has-text('Teach this stretch')");
    await page.waitForSelector(".spkpane .msg.ok:has-text('Saved. The transcriber learns it next.')");
    assert.match(await page.textContent(".spkroster") ?? "", /Mayor Smith . 1 of 2 samples ready/);
    assert.deepEqual(errors, []);
  });
});

describe("sign-up and reset in Chromium", { skip: skipReason() }, () => {
  let browser: Browser, base: string, app: App;
  const mailer = new MemoryMailer();
  const cleanups: (() => unknown)[] = [];
  before(async () => {
    const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
    ({ app, base } = await startApp(hooks, path.join(tmpDir(hooks), "rec"), { secureCookie: false, mailer }));
    browser = await chromium.launch();
  });
  after(async () => {
    await browser?.close();
    for (const f of cleanups.reverse()) await f();
  });

  it("creates an account with the emailed code, then resets its password", async () => {
    const page = await (await browser.newContext()).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto(base + "/login");
    await page.click("#tosignup");
    await page.fill("#su-email", "reader@example.com");
    await page.fill("#su-name", "Reader");
    await page.fill("#su-password", "reader password 1");
    await page.fill("#su-confirm", "reader password 1");
    await page.click("#signupform button");
    await page.waitForSelector("#signupcodeform:not([hidden])");
    assert.match(await page.textContent("#signupsent") ?? "", /reader@example\.com/);
    await page.fill("#su-code", mailer.code("reader@example.com")!);
    await page.click("#signupcodeform button");
    await page.waitForURL(base + "/");
    await page.waitForSelector("#me .userbtn");
    await page.click("#me .userbtn");
    await page.waitForSelector("#me a[href='/account']");
    assert.match(await page.textContent("#me") ?? "", /reader@example\.com/);
    assert.doesNotMatch(await page.textContent("#me") ?? "", /confirm your email/);
    assert.equal(app.accounts.byEmail("reader@example.com")?.role, "user");

    if (await page.locator("#me .usermenu").evaluate((e) => (e as HTMLElement).hidden)) await page.click("#me .userbtn");
    await page.click("#me a:has-text('Sign out')");
    await page.waitForSelector("#me a:has-text('Sign in')");   // reloaded, signed out
    await page.goto(base + "/login");
    await page.fill("#email", "reader@example.com");
    await page.click("#toforgot");
    assert.equal(await page.inputValue("#fg-email"), "reader@example.com");
    await page.click("#forgotform button");
    await page.waitForSelector("#resetform:not([hidden])");
    await page.fill("#rs-code", mailer.code("reader@example.com")!);
    await page.fill("#rs-new", "reader password 2");
    await page.fill("#rs-confirm", "reader password 2");
    await page.click("#resetform button");
    await page.waitForSelector("#signin:not([hidden]) #loginmsg.ok");
    await page.fill("#password", "reader password 2");
    await page.click("#loginform button");
    await page.waitForURL(base + "/");
    assert.deepEqual(errors, []);
  });

  it("the admin's Users list promotes and disables", async () => {
    await app.accounts.create({ email: "boss@example.com", role: "admin", password: "boss password 1", verified: true });
    const page = await (await browser.newContext()).newPage();
    page.on("dialog", (d) => d.accept());
    await page.goto(base + "/login?next=%2Fadmin");
    await page.fill("#email", "boss@example.com");
    await page.fill("#password", "boss password 1");
    await page.click("#loginform button");
    await page.waitForURL(base + "/admin");
    await page.click("#nav-settings");
    await page.click("#t-settings a[href='#people']");
    const row = "#users .row:has-text('reader@example.com')";
    await page.waitForSelector(row);
    await page.click(`${row} button:has-text('Make admin')`);
    await page.waitForSelector(`${row} button:has-text('Make user')`);
    await page.click(`${row} button:has-text('Disable')`);
    await page.waitForSelector(`${row} button:has-text('Enable')`);
    assert.ok(app.accounts.byEmail("reader@example.com")?.disabledAt);
    assert.equal(await page.isVisible("#users .row:has-text('boss@example.com') button"), false);   // not yourself
    await page.click("#nav-settings");
    await page.click("#t-settings a[href='#audit']");
    await page.waitForSelector("#audit .row:has-text('user.update')");
  });
  it("alerts: made from a search, listed and deleted on the account page, stopped from the email's link", async () => {
    await app.accounts.create({ email: "watcher@example.com", role: "user", password: "watcher password 1", verified: true });
    const page = await (await browser.newContext()).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // Signed out: the search offers to sign in.
    await page.goto(base + "/search?q=harbour");
    await page.waitForSelector("#alertbox a");
    assert.match(await page.getAttribute("#alertbox a", "href") ?? "", /^\/login\?next=%2Fsearch%3Fq%3Dharbour$/);
    await page.click("#alertbox a");
    await page.fill("#email", "watcher@example.com");
    await page.fill("#password", "watcher password 1");
    await page.click("#loginform button");
    await page.waitForURL(/\/search\?q=harbour/);
    await page.click("#alertbox button");
    await page.waitForSelector("#alertbox .msg.ok");
    assert.match(await page.textContent("#alertbox") ?? "", /Saved/);
    await page.click("#alertbox button", { force: true }).catch(() => {});    // disabled now: no second alert
    await page.goto(base + "/account");
    await page.waitForSelector("#alertlist .tok");
    assert.equal(await page.innerText("#tabs a[aria-current]"), "Email alerts");
    assert.match(await page.textContent("#alertlist") ?? "", /harbour.*last email none yet/);
    await page.fill("#al-q", "zoning");
    await page.click("#alertform button");
    await page.waitForSelector("#alertlist .tok:nth-child(2)");
    await page.click("#alertlist .tok:has-text('zoning') button");
    await page.waitForSelector("#alertlist .tok:nth-child(2)", { state: "detached" });
    // The email's link asks first, then stops it, with no sign-in.
    const u = app.accounts.byEmail("watcher@example.com")!;
    const token = app.alerts.list(u.id)[0].token;
    const anon = await (await browser.newContext()).newPage();
    anon.on("pageerror", (e) => errors.push(e.message));
    await anon.goto(`${base}/alerts/${token}/stop`);
    await anon.waitForSelector("#box button");
    assert.match(await anon.textContent("#box") ?? "", /harbour/);
    assert.equal(app.alerts.list(u.id).length, 1);                                  // opening the page stopped nothing
    await anon.click("#box button");
    await anon.waitForSelector("#box:has-text('Stopped')");
    assert.equal(app.alerts.list(u.id).length, 0);
    await anon.goto(`${base}/alerts/${token}/stop`);
    await anon.waitForSelector("#box:has-text('already stopped')");
    assert.deepEqual(errors, []);
  });
});

describe("feeds page in Chromium", { skip: skipReason() }, () => {
  let browser: Browser, base: string, app: App, src: Awaited<ReturnType<typeof fakeSource>>;
  const cleanups: (() => unknown)[] = [];
  before(async () => {
    const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
    src = await fakeSource(hooks);
    ({ app, base } = await startApp(hooks, path.join(tmpDir(hooks), "rec"), { secureCookie: false, pollFeeds: false }));
    browser = await chromium.launch();
  });
  after(async () => {
    await browser?.close();
    for (const f of cleanups.reverse()) await f();
  });

  it("adds a feed with the generated form, previews it, runs it", async () => {
    src.state.meetings = [{ id: "m1", title: "Council Meeting", start: "2027-01-12T01:30:00Z", link: "https://zoom.us/j/87093163922?pwd=429539" }];
    await app.accounts.create({ email: "boss@example.com", role: "admin", password: "boss password 1", verified: true });
    const page = await (await browser.newContext()).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) => { errors.push("dialog: " + d.message()); void d.dismiss(); });
    await page.goto(base + "/login?next=%2Fadmin%2Ffeeds");
    await page.fill("#email", "boss@example.com");
    await page.fill("#password", "boss password 1");
    await page.click("#loginform button");
    await page.waitForURL(base + "/admin/feeds");
    await page.waitForSelector("#feeds .empty");

    await page.click("#addbtn");   // the form is folded away until asked for
    await page.selectOption("#f-parser", "test-json");
    await page.fill("#f-name", "Langford council");
    await page.fill("#cfg-url", src.url);
    // No folder prefix typed: it defaults to the first word of the name ("langford").
    await page.click("#previewbtn");
    await page.waitForSelector("#previewbody table");
    const row = await page.textContent("#previewbody table tr:nth-child(2)") ?? "";
    assert.match(row, /Council Meeting/);
    assert.match(row, /Zoom 87093163922/);
    assert.doesNotMatch(await page.content(), /429539/);

    await page.click("#savebtn");
    await page.waitForSelector("#feeds .row:has-text('Langford council')");
    await page.click("#feeds .row:has-text('Langford council') button:has-text('Run now')");
    await page.waitForSelector("#runsbody table");
    assert.match(await page.textContent("#runsbody table") ?? "", /ok/);
    await page.waitForSelector("#feeds .row:has-text('healthy')");

    // Review policy by default: the meeting waits in the queue; Approve schedules it.
    await page.click("#nav-review");
    await page.click("#review-nav a:has-text('Approvals')");
    await page.waitForSelector("#review .row:has-text('Council Meeting') button:has-text('Approve')");
    await page.click("#review .row:has-text('Council Meeting') button:has-text('Approve')");
    await page.waitForSelector("#review .empty");
    await page.click("#approvals a:has-text('Upcoming')");
    await page.waitForSelector("#coverage:has-text('1 scheduled')");
    await page.waitForSelector("#meetings .row:has-text('Council Meeting') .pill.s-scheduled");
    const rowText = await page.textContent("#meetings .row:has-text('Council Meeting')") ?? "";
    assert.match(rowText, /capture langford-council-meeting-/);
    assert.match(rowText, /join link Zoom 87093163922 \(passcode on file\)\s+no stream page yet/);
    assert.equal(await page.getAttribute("#meetings .row:has-text('Council Meeting') .links-line a", "href"), "https://zoom.us/j/87093163922");
    assert.doesNotMatch(await page.content(), /429539/);
    await page.click("#meetings .row:has-text('Council Meeting') button:has-text('History')");
    await page.waitForSelector("#meetings .row:has-text('Council Meeting') table");
    assert.match(await page.textContent("#meetings .row:has-text('Council Meeting') table") ?? "", /approved[\s\S]*added/);
    assert.equal(app.sched.list().length, 1);
    assert.deepEqual(errors, []);
  });
});

describe("redesigned pages in Chromium", { skip: skipReason() }, () => {
  let browser: Browser, base: string, app: App, out: string;
  const cleanups: (() => unknown)[] = [];
  before(async () => {
    const hooks: HasAfter = { after: (fn) => cleanups.push(fn) };
    out = path.join(tmpDir(hooks), "rec");
    ({ app, base } = await startApp(hooks, out, { secureCookie: false }));
    fixtures(app, out);
    browser = await chromium.launch();
  });
  after(async () => {
    await browser?.close();
    for (const f of cleanups.reverse()) await f();
  });

  async function signIn(email: string, password: string, next: string) {
    const page = await (await browser.newContext()).newPage();
    page.on("dialog", (d) => void d.accept());
    await page.goto(base + "/login?next=" + encodeURIComponent(next));
    await page.fill("#email", email);
    await page.fill("#password", password);
    await page.click("#loginform button");
    await page.waitForURL(base + next);
    return page;
  }

  it("/embed/upcoming lists the next meetings and may be framed", async () => {
    const r = await fetch(base + "/embed/upcoming?limit=3");
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-frame-options"), null);
    assert.match(r.headers.get("content-security-policy") ?? "", /frame-ancestors/);
    const page = await (await browser.newContext()).newPage();
    await page.goto(base + "/embed/upcoming?limit=3&theme=dark&title=0");
    await page.waitForSelector(".mcard");
    assert.equal(await page.getAttribute("html", "data-theme"), "dark");
    assert.equal(await page.getAttribute(".mcard", "target"), "_blank");
    assert.equal(await page.isHidden("#h"), true);
    await page.goto(base + "/embed/upcoming?source=Nowhere");
    await page.waitForSelector(".empty:has-text('No upcoming meetings')");
  });

  it("account: tabs, an embed builder for a meeting and for the upcoming list", async () => {
    await app.accounts.create({ email: "embedder@example.com", role: "user", password: "embedder password", verified: true });
    const page = await signIn("embedder@example.com", "embedder password", "/account");
    await page.waitForSelector("#tokens:not([hidden])");           // API keys first
    assert.equal(await page.isHidden("#p-embed"), true);
    assert.match(await page.textContent("#snip") ?? "", /Authorization: Bearer mnt_/);
    await page.click("#tabs a[href='#embed']");
    await page.waitForSelector("#p-embed:not([hidden])");
    assert.equal(await page.isHidden("#tokens"), true);
    await page.selectOption("#em-m", "council-a");
    await page.check("#em-tr");
    assert.match(await page.inputValue("#em-code"), /\/embed\/council-a\?transcript=1" width="640" height="640"/);
    assert.match(await page.inputValue("#up-code"), /\/embed\/upcoming\?limit=5" width="420"/);
    await page.fill("#up-n", "3");
    await page.selectOption("#up-th", "dark");
    assert.match(await page.inputValue("#up-code"), /\/embed\/upcoming\?limit=3&theme=dark" width="420" height="322"/);
    // The tab is a link: a fresh load of /account#embed opens it.
    await page.goto(base + "/account#embed");
    await page.waitForSelector("#p-embed:not([hidden])");
  });

  it("admin: tabs, and an overview of what is running and what needs attention", async () => {
    await app.accounts.create({ email: "ops@example.com", role: "admin", password: "ops password 1", verified: true });
    const page = await signIn("ops@example.com", "ops password 1", "/admin");
    await page.waitForSelector("#now .row, #now .empty");
    assert.equal(await page.isVisible("#t-overview"), true);
    assert.equal(await page.isHidden("#t-people"), true);
    await page.waitForSelector("#next .row:has-text('live-e')");   // scheduled capture listed under Coming up
    await page.click("#nav-settings");
    await page.click("#t-settings a[href='#people']");
    await page.waitForSelector("#users .row:has-text('ops@example.com')");
    assert.equal(await page.isHidden("#t-overview"), true);
    await page.click("#nav-settings");
    await page.click("#t-settings a[href='#audit']");
    await page.waitForSelector("#t-audit:not([hidden])");
    assert.equal(await page.getAttribute("#nav-settings", "aria-current"), "page");
  });

  it("ui review: one nav label, lengths and zones in words, numbers grouped, the embed previewed in the page", async () => {
    await app.accounts.create({ email: "ui@example.com", role: "admin", password: "ui password 123", verified: true });
    const page = await signIn("ui@example.com", "ui password 123", "/account");
    await page.waitForSelector("#sitenav a");
    const nav = await page.textContent("#sitenav") ?? "";
    assert.doesNotMatch(nav, /For developers/);
    assert.match(await page.innerText("#sitefoot"), /For developers/);
    assert.doesNotMatch(nav, /Embed & API/);
    // Lengths read as lengths, not clock times; the zone has a name.
    await page.goto(base + "/m/council-a");
    await page.waitForSelector(".mtitle");
    assert.deepEqual(await page.evaluate(() => { const g = globalThis as unknown as { lenOf(n: number): string }; return [60, 3600, 3900, 7260, 20].map((n) => g.lenOf(n)); }), ["1 min", "1 hour", "1 hour 5 min", "2 hours 1 min", "1 min"]);
    assert.match(await page.evaluate(() => (globalThis as unknown as { TZNAME: string }).TZNAME), /^Pacific Time/);
    await page.goto(base + "/admin");
    await page.waitForSelector("#feedsum");
    assert.deepEqual(await page.evaluate(() => { const g = globalThis as unknown as { groupId(s: string): string }; return ["84342909811", "8434290981", "843429098", "abc"].map((x) => g.groupId(x)); }), ["843 4290 9811", "843 429 0981", "843 429 098", "abc"]);
    // The embed builder previews in the page, under the code, and keeps the options just set.
    await page.goto(base + "/account#embed");
    await page.waitForSelector("#em-m option", { state: "attached" });
    await page.check("#em-tr");
    await page.click("#em-prev");
    await page.waitForSelector("#em-frame iframe");
    assert.match(await page.getAttribute("#em-frame iframe", "src") ?? "", /\/embed\/.+transcript=1/);
    assert.match(await page.textContent("#oe-example") ?? "", /^\/oembed\?url=http/);
  });

  it("meeting page: a recording's events read as plain history lines", async () => {
    const page = await (await browser.newContext()).newPage();
    await page.goto(base + "/m/council-a");
    await page.waitForSelector(".mtitle");
    const lines = await page.evaluate(() => {
      const g = globalThis as unknown as { changeText(c: object): string };
      return [
        g.changeText({ kind: "recording_started" }), g.changeText({ kind: "recording_ended", detail: "40 min, 2 parts" }), g.changeText({ kind: "stitch_started" }),
        g.changeText({ kind: "stitch_ended", detail: "38 min" }), g.changeText({ kind: "encoding_started", detail: "720p, 480p" }), g.changeText({ kind: "encoding_ended", detail: "720p, 480p" }),
        g.changeText({ kind: "transcript_started" }),
      ];
    });
    assert.deepEqual(lines, ["Recording started", "Recording ended (40 min, 2 parts)", "Joining the recording's parts into one video", "Video ready (38 min)",
      "Making smaller copies (720p, 480p)", "Smaller copies ready (720p, 480p)", "Transcription started"]);
  });

  it("meeting page: edit and delete controls for admins only", async () => {
    const hand = app.sched.meetings.create({ title: "Parks hearing", platform: "zoom", link: "", start: new Date(Date.now() + 72 * 3_600_000).toISOString(), slug: "parks-hearing" });
    // The public never sees the controls.
    const anon = await (await browser.newContext()).newPage();
    await anon.goto(base + "/m/parks-hearing");
    await anon.waitForSelector(".mtitle");
    assert.equal(await anon.isHidden("#adminbox"), true);
    // An admin edits the title and start, then deletes it.
    await app.accounts.create({ email: "editor@example.com", role: "admin", password: "editor password 1", verified: true });
    const page = await signIn("editor@example.com", "editor password 1", "/m/parks-hearing");
    await page.waitForSelector("#adminbox:not([hidden])");
    // Closed until asked: Open in admin is what shows; Edit and Delete are behind "Edit or delete".
    assert.equal(await page.isVisible("#adminbox a:has-text('Open in admin')"), true);
    assert.equal(await page.isVisible("#adminbox button:has-text('Delete meeting')"), false);
    await page.click("#adminbox summary");
    await page.click("#adminbox button:has-text('Edit details')");
    await page.waitForSelector("#ed-title");
    assert.equal(await page.inputValue("#ed-title"), "Parks hearing");
    await page.fill("#ed-title", "Parks and trails hearing");
    await page.fill("#ed-body", "Parks");
    await page.click("#adminbox button:has-text('Save')");
    await page.waitForSelector(".mtitle:has-text('Parks and trails hearing')");
    assert.equal(app.sched.meetings.get(hand.id)!.body, "Parks");
    await page.click("#adminbox summary");
    await page.click("#adminbox button:has-text('Delete meeting')");   // the dialog is accepted
    await page.waitForURL(base + "/");
    assert.equal(app.sched.meetings.get(hand.id), undefined);
  });

  it("player: a Quality menu when smaller copies exist; the choice is remembered", async () => {
    for (const h of [720, 360]) writeFileSync(path.join(out, "council-a", `council-a.${h}p.mp4`), "x".repeat(100));
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await page.goto(base + "/m/council-a");
    await page.waitForSelector("#player video");
    assert.deepEqual(await page.$$eval("select.quality option", (o) => o.map((x) => (x as HTMLOptionElement).value)), ["auto", "orig", "720", "360"]);
    // Auto on a desktop-sized window: the smallest copy that is still sharp (720), not the original.
    assert.match(await page.getAttribute("#player video", "src") ?? "", /council-a\.720p\.mp4$/);
    await page.selectOption("select.quality", "360");
    assert.match(await page.getAttribute("#player video", "src") ?? "", /council-a\.360p\.mp4$/);
    assert.match(await page.getAttribute("#player .links a", "href") ?? "", /council-a\.360p\.mp4$/);
    assert.equal(await page.getAttribute("#player .links a", "download"), "council-a.360p.mp4");
    await page.selectOption("select.quality", "orig");
    assert.match(await page.getAttribute("#player video", "src") ?? "", /council-a\.mp4$/);
    assert.equal(await page.evaluate(() => localStorage.getItem("minutes.quality")), "orig");
    // The choice is remembered on the next visit, and the download follows it.
    await page.reload();
    await page.waitForSelector("#player video");
    assert.match(await page.getAttribute("#player video", "src") ?? "", /council-a\.mp4$/);
    assert.equal(await page.inputValue("select.quality"), "orig");
    assert.match(await page.getAttribute("#player .links a", "href") ?? "", /council-a\.mp4$/);
    await page.goto(base + "/embed/council-a");
    await page.waitForSelector("select.quality");
    assert.deepEqual(await page.$$eval("select.quality option", (o) => o.map((x) => (x as HTMLOptionElement).value)), ["auto", "orig", "720", "360"]);
    // A phone (390 px wide, twice the pixel density) gets the 480p copy by itself.
    writeFileSync(path.join(out, "council-a", "council-a.480p.mp4"), "x".repeat(100));
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 2 })).newPage();
    await phone.goto(base + "/m/council-a");
    await phone.waitForSelector("#player video");
    assert.match(await phone.getAttribute("#player video", "src") ?? "", /council-a\.480p\.mp4$/);
  });

  it("quick fixes: no 'Upcoming' pill on upcoming cards, a review meeting listed once, captures named by their meeting", async () => {
    const page = await (await browser.newContext()).newPage();
    await page.goto(base + "/");
    await page.waitForSelector("#upcoming .mcard");
    assert.equal(await page.locator("#upcoming .pill", { hasText: /^upcoming$/i }).count(), 0);
    // A meeting waiting for review appears in the queue only, not again under Upcoming meetings.
    const pending = app.sched.meetings.create({ title: "Parks review", platform: "", link: "", start: new Date(Date.now() + 5 * 86_400_000).toISOString(), slug: "parks-review", review: "pending" });
    await app.accounts.create({ email: "fixer@example.com", role: "admin", password: "fixer password 1", verified: true });
    const admin = await signIn("fixer@example.com", "fixer password 1", "/admin/feeds");
    await admin.goto(base + "/admin/feeds#review");
    await admin.waitForSelector("#q-" + pending.id);
    assert.equal(await admin.locator("#m-" + pending.id).count(), 0);
    assert.match(await admin.textContent("#q-" + pending.id) ?? "", /Merge into|Approve/);
    // Captures are named by their meeting, with the folder name as a tooltip.
    const liveE = app.sched.meetings.get(app.sched.list().find((j) => j.slug === "live-e")!.meetingRef)!;
    liveE.title = "Evening hearing";
    app.sched.meetings.save(liveE);
    await admin.goto(base + "/admin#captures");
    await admin.waitForSelector("#jobs .row .title[title='live-e']");
    const shown = (await admin.locator("#jobs .row .title[title='live-e']").textContent()) ?? "";
    assert.match(shown, /Evening hearing/);
    assert.doesNotMatch(shown, /live-e/);
  });

  it("transcript search: a count, every match highlighted, previous and next step through them, the lines stay", async () => {
    const dir = path.join(out, "council-a");
    writeFileSync(path.join(dir, "council-a.transcript.json"), JSON.stringify({ model: "m", segments: [
      { start: 1, text: "Call to order. The order of business follows.", label: "Speaker 1" }, { start: 5, text: "Roll call.", label: "Speaker 1" },
      { start: 9, text: "Quorum present, in order.", label: "Speaker 2" }, { start: 20, text: "I move the agenda.", label: "Speaker 2" }] }));
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "/m/council-a");
    await page.waitForSelector(".tline");
    assert.equal(await page.isDisabled(".snav[aria-label='Next match']"), true);                                   // nothing to step through yet
    await page.fill(".thead input", "order");
    assert.equal((await page.textContent(".scount"))?.trim(), "1 of 3 matches");
    assert.equal(await page.locator(".tline").count(), 4);                                                         // no line is hidden
    assert.equal(await page.locator(".tline mark").count(), 3);                                                    // two in one line, one in another
    assert.equal(await page.locator(".tline:visible").count(), 4);
    assert.equal(await page.locator("mark.cur").count(), 1);
    assert.equal(await page.textContent("mark.cur"), "order");
    assert.equal(await page.textContent(".tline .tx"), "Call to order. The order of business follows.");           // the text is the same, only marked
    await page.click(".snav[aria-label='Next match']");
    assert.equal((await page.textContent(".scount"))?.trim(), "2 of 3 matches");
    await page.click(".snav[aria-label='Next match']");
    await page.click(".snav[aria-label='Next match']");
    assert.equal((await page.textContent(".scount"))?.trim(), "1 of 3 matches");                                    // wraps round
    await page.click(".snav[aria-label='Previous match']");
    assert.equal((await page.textContent(".scount"))?.trim(), "3 of 3 matches");
    assert.match(await page.locator("mark.cur").evaluate((e) => e.parentElement!.textContent ?? ""), /Quorum present/);
    await page.press(".thead input", "Enter");
    assert.equal((await page.textContent(".scount"))?.trim(), "1 of 3 matches");
    await page.press(".thead input", "Shift+Enter");
    assert.equal((await page.textContent(".scount"))?.trim(), "3 of 3 matches");
    await page.fill(".thead input", "QUORUM");                                                                        // case does not matter
    assert.equal((await page.textContent(".scount"))?.trim(), "1 of 1 match");
    await page.fill(".thead input", "zebra");
    assert.equal((await page.textContent(".scount"))?.trim(), "No matches");
    assert.equal(await page.locator(".tline mark").count(), 0);
    assert.equal(await page.isDisabled(".snav[aria-label='Next match']"), true);
    await page.fill(".thead input", "<b>");                                                                         // text, never markup
    assert.equal((await page.textContent(".scount"))?.trim(), "No matches");
    await page.fill(".thead input", "");
    assert.equal((await page.textContent(".scount"))?.trim(), "");
    assert.equal(await page.locator(".tline mark").count(), 0);
    assert.equal(await page.textContent(".tline .tx"), "Call to order. The order of business follows.");
    assert.deepEqual(errors, []);
  });

  it("meeting page: documents before sharing, one title, a speaker's lines grouped, a calendar entry for what's coming", async () => {
    const dir = path.join(out, "council-a");
    writeFileSync(path.join(dir, "council-a.transcript.json"), JSON.stringify({ model: "m", segments: [
      { start: 1, text: "Call to order.", label: "Speaker 1" }, { start: 5, text: "Roll call.", label: "Speaker 1" }, { start: 9, text: "Quorum present.", label: "Speaker 1" },
      { start: 20, text: "I move the agenda.", label: "Speaker 2" }] }));
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await page.goto(base + "/m/council-a");
    await page.waitForSelector(".tline");
    // Section order: what the city published comes before the share box.
    assert.equal(await page.evaluate(() => { const l = document.getElementById("links")!, s = document.getElementById("share")!; return !!(l.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING); }), true);
    // The title is on the page once (the player has no heading of its own).
    assert.equal(await page.locator("#player h3").count(), 0);
    // A speaker's next lines don't repeat the name (kept in the markup, hidden), and a search shows every name.
    assert.equal(await page.locator(".tline.same").count(), 2);
    assert.equal(await page.locator(".tline.same .tw").first().evaluate((e) => getComputedStyle(e).visibility), "hidden");
    await page.fill(".thead input", "roll");
    assert.equal(await page.locator(".tline.same .tw").first().evaluate((e) => getComputedStyle(e).visibility), "visible");
    // The footnote is plain; the technical detail is behind a disclosure.
    assert.match(await page.textContent(".transcript .hint:not(summary)") ?? "", /Made automatically/);
    assert.equal(await page.isVisible(".techdetails .hint:has-text('Whisper')"), false);
    // A meeting still to come: copy link and a calendar entry, no embed controls.
    await page.goto(base + "/m/live-e");
    await page.waitForSelector("#share .share-row");
    assert.equal(await page.locator("#share details").count(), 0);
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("#share button:has-text('Add to calendar')")]);
    const ics = readFileSync((await download.path())!, "utf8");
    assert.match(ics, /BEGIN:VEVENT[\s\S]*DTSTART:\d{8}T\d{6}Z[\s\S]*DTEND:\d{8}T\d{6}Z[\s\S]*SUMMARY:.+[\s\S]*END:VEVENT/);
    assert.match(ics, /\r\n$/);
    assert.match(download.suggestedFilename(), /\.ics$/);
    // On a phone the sign-in stays on the brand's row, with the navigation below it.
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
    await phone.goto(base + "/m/council-a");
    await phone.waitForSelector("#me a");
    const y = await phone.evaluate(() => ({ brand: document.querySelector("header h1")!.getBoundingClientRect().top, me: document.getElementById("me")!.getBoundingClientRect().top,
      nav: document.getElementById("sitenav")!.getBoundingClientRect().top }));
    assert.ok(Math.abs(y.brand - y.me) < 12 && y.nav > y.me + 10, JSON.stringify(y));
  });

  it("home and search: quieter updates, plain headings, a footer, municipality search", async () => {
    app.sched.meetings.create({ title: "Cancelled hearing", platform: "", link: "", start: new Date(Date.now() - 3 * 86_400_000).toISOString(), slug: "cancelled-hearing", status: "cancelled" });
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await page.goto(base + "/");
    await page.waitForSelector("#upcoming .mcard");
    await page.waitForSelector("#past .mcard:has-text('Cancelled hearing')");
    // Headings and pills are sentence case.
    assert.equal(await page.locator("h2").first().evaluate((e) => getComputedStyle(e).textTransform), "none");
    // Updates: a meeting's documents become one line, transcription started is left out, news stays.
    const lines = await page.evaluate(() => {
      const m = (id: string) => ({ id, title: id, source: "Langford Council" });
      const c = (kind: string, at: string, id: string, doc?: string) => ({ kind, at, meeting: m(id), doc: doc ? { title: doc, type: "x", url: null } : null, from: null, to: "2026-12-01T01:30:00Z" });
      // @ts-expect-error a page global
      return groupUpdates([c("document_added", "2026-11-27T10:03:00Z", "a", "Agenda (PDF)"), c("document_added", "2026-11-27T10:02:00Z", "a", "Cover"), c("document_added", "2026-11-27T10:01:00Z", "a", "Notice"),
        c("transcript_started", "2026-11-27T09:00:00Z", "b"), c("transcript_done", "2026-11-27T08:00:00Z", "b"), c("document_added", "2026-11-27T07:00:00Z", "c", "Agenda")]).map((u: { meeting: { id: string }; text: string }) => [u.meeting.id, u.text]);
    });
    assert.deepEqual(lines, [["a", "3 documents added or updated"], ["b", "Transcript ready"], ["c", "Added Agenda"]]);
    // The updates box is open on a wide window and closed on a phone.
    assert.equal(await page.getAttribute("#updbox", "open") !== null, true);
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
    await phone.goto(base + "/");
    await phone.waitForSelector("#upcoming .mcard");
    assert.equal(await phone.getAttribute("#updbox", "open"), null);
    // A meeting with nothing to watch reads quieter.
    assert.ok(await page.locator(".mcard.quiet").count() >= 1);
    // The footer says what the site is and where the developer pages are; no contact link unless the operator set one.
    assert.match(await page.textContent("#sitefoot") ?? "", /check the video before quoting/);
    assert.equal(await page.locator("#sitefoot a[href='/developers']").count(), 1);
    const cards = await page.locator(".home .mcard").count();
    assert.ok(cards > 0);
    assert.equal(await page.locator(".home .mcard .p").count(), cards, "every meeting keeps a thumbnail slot");
    const lay = await page.evaluate(() => {
      const box = document.getElementById("updates")!;
      const row = (globalThis as unknown as { updateRow(u: object, hide: string): HTMLElement }).updateRow(
        { at: new Date(Date.now() - 3_600_000).toISOString(), meeting: { id: "x", title: "Council", source: "Langford" }, horn: true, when: "Mon, Dec 1, 7:00 PM", text: "Announced for Mon, Dec 1, 7:00 PM" }, "");
      box.appendChild(row);
      const rect = (sel: string) => row.querySelector(sel)!.getBoundingClientRect();
      const src = rect(".src"), w = rect(".w"), a = rect("a"), ev = rect(".ev");
      const out = {
        horn: !!row.querySelector(".horn svg"),
        words: /Announced for/.test(row.querySelector(".ev")!.textContent ?? ""),
        srcBeforeTime: src.left < w.left && Math.abs(src.top - w.top) < 8,
        titleNext: a.top >= src.bottom - 2,
        evOwnLine: ev.top >= a.bottom - 2 && getComputedStyle(row.querySelector(".ev")!).display === "block",
        date: (row.querySelector(".ev")!.textContent ?? "").includes("Dec 1"),
      };
      row.remove();
      return out;
    });
    assert.deepEqual(lay, { horn: true, words: false, srcBeforeTime: true, titleNext: true, evOwnLine: true, date: true });
    await page.click("#sitefoot a[href='/developers']");
    await page.waitForSelector("#webhooks");
    assert.match(await page.textContent("#api") ?? "", /GET \/api\/v1\/meetings/);
    assert.match(await page.textContent("#mcp") ?? "", /list_municipalities/);
    assert.match(await page.textContent("#webhooks") ?? "", /recording\.ended/);
    assert.equal(await page.locator("#sitefoot a:has-text('Report a mistake')").count(), 0);
    // Search: examples to click before anything is typed, and a municipality filter.
    await page.goto(base + "/search");
    await page.waitForSelector("#tryrow a.chip");
    assert.ok(await page.locator("#tryrow a.chip").count() >= 4);
    assert.equal(await page.locator("#source").count(), 1);
    await page.click("#tryrow a.chip >> nth=0");
    await page.waitForURL(/\/search\?q=/);
    assert.equal(await page.isHidden("#tryrow"), true);
  });

  it("admin: the Sign-ins tab shows Zoom and Teams, how to sign in again, and an upload that takes only a file", async () => {
    await app.accounts.create({ email: "signer@example.com", role: "admin", password: "signer password 1", verified: true });
    const page = await signIn("signer@example.com", "signer password 1", "/admin#signins");
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.waitForSelector("#signlist .signcard:has-text('Microsoft Teams')");
    assert.equal(await page.locator("#signlist .signcard").count(), 2);
    const teams = page.locator("#signlist .signcard", { hasText: "Microsoft Teams" });
    assert.match(await teams.textContent() ?? "", /Optional.*guest/);
    await teams.locator("summary").click();
    await teams.locator("button:has-text('Get a command')").click();
    await teams.locator("code").waitFor();
    assert.match(await teams.locator("code").textContent() ?? "", /^minutes login --platform teams --to http:\/\/127\.0\.0\.1:\d+ --code [A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    // Run "the command": the session is sent with the code, and the page notices on its own.
    const code = /--code ([A-Z2-9-]{14})/.exec(await teams.locator("code").textContent() ?? "")![1];
    const sent = await fetch(base + "/api/sessions/upload", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, state: { cookies: [{ name: "m", value: "v", domain: ".microsoft.com", path: "/", expires: -1 }], origins: [] } }) });
    assert.equal(sent.status, 200);
    await page.waitForSelector("#signlist .signcard:has-text('Microsoft Teams') :text('Sign-in received')", { timeout: 15_000 });
    assert.equal(await page.locator("#signlist code").count(), 0, "the used command is gone");
    assert.equal(await teams.locator("input[type=file]").count(), 1);
    assert.equal(await teams.locator("button:has-text('Use this file')").isDisabled(), true, "nothing chosen yet");
    // The tab bar is the same everywhere.
    await page.goto(base + "/admin/flags");
    await page.click("#nav-settings");
    assert.equal(await page.getAttribute("#t-settings a:has-text('sign-ins')", "href"), "#signins");
    assert.equal(await page.getAttribute("#t-settings a:has-text('Webhooks')", "href"), "#webhooks");
    assert.deepEqual(errors, []);
  });

  it("admin: Feeds in the tab shell with the form folded away, readable audit sentences, a tidier overview and people page", async () => {
    const u = await app.accounts.create({ email: "tidy@example.com", role: "admin", password: "tidy password 1", verified: true });
    const page = await signIn("tidy@example.com", "tidy password 1", "/admin/feeds");
    await page.waitForSelector("#nav-settings[aria-current='page']");
    assert.deepEqual(await page.locator("#tabs a").allInnerTexts(), ["Today", "Meetings", "Review", "Settings"]);
    assert.equal(await page.getAttribute("#nav-review", "href"), "/admin/flags");
    assert.equal(await page.isHidden("#calendar"), true);
    assert.equal(await page.isHidden("#formbox"), true);
    await page.click("#addbtn");
    await page.waitForSelector("#formbox:not([hidden])");
    assert.equal(await page.getAttribute("#advbox", "open"), null, "advanced settings start closed");
    await page.fill("#f-name", "Colwood Council");
    assert.equal(await page.evaluate(() => (window as unknown as { formBody(): { slugPrefix: string } }).formBody().slugPrefix), "colwood", "the folder prefix defaults to the first word of the name");
    await page.click("#cancelbtn");
    assert.equal(await page.isHidden("#formbox"), true);

    // The audit log reads as sentences, with the raw fields behind Details.
    const actor = { id: u.id, label: "tidy@example.com", ip: "192.168.1.5" };
    app.audit.record(actor, "feed.update", { type: "feed", id: "f1", label: "Saanich Council" }, { config: { baseUrl: "https://a.example/" } }, { config: { baseUrl: "https://a.example/", linksUrl: "https://b.example/" } });
    app.audit.record(actor, "user.update", { type: "user", id: "u9", label: "someone@example.com" }, { role: "user" }, { role: "admin" });
    await page.goto(base + "/admin#audit");
    await page.waitForSelector("#audit .row .title:has-text('Made someone@example.com an admin')");
    assert.match(await page.textContent("#audit") ?? "", /Changed the feed Saanich Council: the meeting links page/);
    assert.doesNotMatch(await page.textContent("#audit .row .title") ?? "", /feed\.update|user\.update/);
    assert.equal(await page.locator("#audit details.change-detail[open]").count(), 0);
    await page.click("#audit .row:has-text('Saanich Council') summary");
    assert.match(await page.textContent("#audit .row:has-text('Saanich Council') details") ?? "", /192\.168\.1\.5/);
    // Overview: a feeds card, and the settings line after the columns rather than inside "Right now".
    await page.goto(base + "/admin#overview");
    await page.waitForSelector("#feedsum");
    assert.equal(await page.evaluate(() => !!(document.getElementById("feedsum")!.compareDocumentPosition(document.getElementById("meta")!) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
    assert.equal(await page.locator("#now #meta").count(), 0);
    // The Zoom login banner belongs to Overview and Captures only.
    assert.equal(await page.isVisible("#login"), true);
    await page.goto(base + "/admin#people");
    assert.equal(await page.isHidden("#login"), true);
    // People: a revoked key is folded away until asked for.
    const t = app.tokens.create(u.id, { label: "old key" });
    app.tokens.revoke(t.record.id);
    await page.reload();
    await page.waitForSelector("#tokens button:has-text('Show 1 revoked or expired key')");
    assert.equal(await page.locator("#tokens .row .title:has-text('old key')").count(), 0);
    await page.click("#tokens button:has-text('Show 1 revoked or expired key')");
    await page.waitForSelector("#tokens .row .title:has-text('old key')");
  });

  it("account: no 'Signed in / Continue' card (the header says who is signed in)", async () => {
    await app.accounts.create({ email: "plain@example.com", role: "user", password: "plain password 1", verified: true });
    const page = await signIn("plain@example.com", "plain password 1", "/account");
    await page.waitForSelector("#tabs a");
    assert.equal(await page.isHidden("#account"), true);
    assert.equal(await page.locator("h2:has-text('Signed in')").count(), 0);
    assert.equal(await page.isVisible("#home"), false);
    assert.match(await page.textContent("#me") ?? "", /plain@example\.com/);
  });

  it("Review shows one line at a time, keeps related reports together and advances after a decision", async () => {
    await app.accounts.create({ email: "queue@example.com", role: "admin", password: "queue password 1", verified: true });
    const report = (start: number, reason: string, slug = "council-a") => app.flags.create({
      recSlug: slug, meetingSlug: slug, meetingTitle: slug, index: start, start, text: "Line at " + start,
      speaker: null, reason, comment: "Check " + reason, userId: null,
    });
    report(4, "speaker");
    report(4, "transcription");
    report(8, "speaker");
    report(12, "private", "other-meeting");
    const page = await signIn("queue@example.com", "queue password 1", "/admin/flags");
    await page.setViewportSize({ width: 390, height: 800 });
    await page.waitForSelector("#list .urgent");
    assert.equal(await page.innerText("#position"), "Line 1 of 3");
    assert.equal(await page.locator("#list .card").count(), 1);
    await page.selectOption("#f-meeting", "council-a");
    await page.selectOption("#f-reason", "speaker");
    assert.equal(await page.innerText("#position"), "Line 1 of 2");
    assert.equal(await page.locator("#list .rep").count(), 2);
    assert.match(await page.innerText("#list .acts .primary"), /Rename/);
    await page.click("#list button:has-text('Correct the words')");
    await page.fill("#list textarea", "Unsaved edit");
    await page.click("#next-line");
    assert.equal(await page.innerText("#list .quote"), "Line at 8");
    await page.click("#prev-line");
    assert.equal(await page.inputValue("#list textarea"), "Unsaved edit");
    await page.click("#list button:has-text('Cancel'):visible");
    await page.click("#list button:has-text('Mark fixed')");
    await page.waitForSelector("#position:has-text('Line 1 of 1')");
    assert.equal(await page.innerText("#list .quote"), "Line at 8");
    assert.equal(await page.inputValue("#f-meeting"), "council-a");
    assert.equal(await page.inputValue("#f-reason"), "speaker");
    assert.equal(await page.innerText("#b-flags"), "2");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.close();
  });

  it("Today shows open work, flags unavailable checks and defers unrelated admin data", async () => {
    await app.accounts.create({ email: "today@example.com", role: "admin", password: "today password 1", verified: true });
    const page = await signIn("today@example.com", "today password 1", "/account");
    const calls: string[] = [];
    page.on("request", req => {
      const u = new URL(req.url());
      if (u.pathname.startsWith("/api/admin/")) calls.push(u.pathname + u.search);
    });
    await page.route("**/api/admin/flags?*", route => route.fulfill({ json: { counts: { open: 19, private: 1, suggestions: 2 } } }));
    await page.route("**/api/admin/meetings?view=review", route => route.fulfill({ status: 503, json: { error: "Unavailable" } }));
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(base + "/admin");
    await page.waitForSelector("#attn:has-text('19 open reports')");
    await page.waitForSelector("#attn:has-text('Couldn’t refresh Approvals')");
    assert.match(await page.innerText("#attn"), /2 speaker suggestions/);
    assert.doesNotMatch(await page.innerText("#attn"), /All clear|No outstanding/);
    assert.equal(await page.innerText("#b-flags"), "21");
    assert.equal(await page.getAttribute("#attn a:has-text('Review')", "href"), "/admin/flags");
    assert.equal(await page.evaluate(() => document.querySelector("#tabs")!.scrollWidth <= innerWidth), true);
    assert.deepEqual(calls.filter(c => /users|tokens|usage|audit(?![?]limit=8)/.test(c)), []);
    assert.equal(await page.locator("#recs .row, #jobs .row").count(), 0);
    await page.click("#nav-settings");
    await page.click("#t-settings a[href='#people']");
    await page.waitForSelector("#users .row");
    assert.ok(calls.includes("/api/admin/users"));
    await page.close();
  });

  it("admin on a phone and the leftovers: attention first, optional capture fields folded, plain recording status with a public link", async () => {
    await app.accounts.create({ email: "phone@example.com", role: "admin", password: "phone password 1", verified: true });
    const page = await signIn("phone@example.com", "phone password 1", "/admin");
    await page.setViewportSize({ width: 390, height: 800 });
    await page.waitForSelector("#feedsum");
    assert.equal(await page.evaluate(() => document.querySelector("#tabs")!.scrollWidth <= innerWidth), true);
    await page.click(".today .action");
    await page.waitForSelector("#link");
    assert.ok((await page.locator("#link").boundingBox())!.y < 600);
    await page.click("#nav-today");
    await page.waitForSelector("#feedsum");
    const top = (sel: string) => page.evaluate((s) => document.querySelector(s)!.getBoundingClientRect().top, sel);
    const [attn, now, next, feeds, recent] = [await top(".o-attn"), await top(".o-now"), await top(".o-next"), await top(".o-feeds"), await top(".o-recent")];
    assert.ok(attn < now && now < next && next < feeds && feeds < recent, JSON.stringify({ attn, now, next, feeds, recent }));
    // The settings line is under the cards, as one wrapping flex row (not laid out as loose items above them).
    assert.ok(await top(".ovmeta") > recent, "settings line under the cards");
    assert.equal(await page.$eval(".ovmeta", (e) => getComputedStyle(e).display), "flex");
    await page.setViewportSize({ width: 1280, height: 900 });
    // On a wide window the two columns are as before: attention beside "Right now".
    const wide = await page.evaluate(() => ({ a: document.querySelector(".o-attn")!.getBoundingClientRect().left, n: document.querySelector(".o-now")!.getBoundingClientRect().left }));
    assert.ok(wide.a > wide.n + 100, JSON.stringify(wide));
    // Captures: the optional fields start folded; an edit opens them.
    await page.goto(base + "/admin#captures");
    await page.waitForSelector("#moreopts");
    assert.equal(await page.getAttribute("#moreopts", "open"), null);
    assert.equal(await page.isVisible("#email"), false);
    await page.waitForSelector("#jobs .row button:has-text('Edit')");
    await page.click("#jobs .row button:has-text('Edit')");
    await page.waitForSelector("#moreopts[open]");
    // Recordings: "recorded" rather than the raw outcome, and a way to the public page.
    await page.goto(base + "/admin#recordings");
    await page.waitForSelector("#recs .row:has-text('council-a')");
    // The replay header no longer offers the manifest (the server refuses it: it holds the passcode).
    assert.equal(await page.locator("#recs .row .sub.small").first().isVisible(), true);
    assert.doesNotMatch(await page.textContent("#recs") ?? "", /\(transcribing\)|manifest/);
    assert.match(await page.textContent("#recs .row:has-text('council-a') .pill") ?? "", /^recorded$/);
    assert.equal(await page.locator("#recs .row:has-text('council-a') a:has-text('Public page')").getAttribute("href"), "/m/council-a");
  });
});

