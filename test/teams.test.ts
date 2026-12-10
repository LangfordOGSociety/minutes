import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkLink, findLink, platformFor } from "../src/platforms/registry.js";
import { teams, teamsName, webClientUrl } from "../src/platforms/teams.js";

const MEETUP = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_OWUzMTIwNmItYmZjNi00OWFjLTk3N2ItOTY0Mzc1YmI2NmY4%40thread.v2/0?context=%7b%22Tid%22%3a%22x%22%7d";
const MEET = "https://teams.microsoft.com/meet/123456789012?p=AbCdEf";
const LIVE = "https://teams.live.com/meet/9876543210123?p=Zz9";

describe("teams links", () => {
  it("claims invites on the two Teams hosts and nothing else", () => {
    // Saanich's 2026-12-07 invite has a 16-digit ID ("284 836 284 223 202 6"): it was refused, so the meeting got no capture.
    for (const l of [MEETUP, MEET, LIVE, "https://teams.microsoft.com/meet/2848362842232026?p=UcQPzxS8Opc1fqcXpK"]) assert.equal(platformFor(l)?.id, "teams", l);
    for (const l of ["https://teams.microsoft.com.evil.example/l/meetup-join/x", "https://evil.example/l/meetup-join/x",
                     "http://teams.microsoft.com/l/meetup-join/x/0", "https://teams.microsoft.com/",
                     "https://teams.microsoft.com/l/meetup-join/", "https://u:p@teams.microsoft.com/meet/123456789012",
                     "https://teams.live.com/l/meetup-join/x/0", "https://teams.microsoft.com/meet/abc"]) {
      assert.equal(platformFor(l), undefined, l);
    }
    assert.equal(checkLink(" " + MEET + " ").link, MEET);
    assert.throws(() => teams.normalize("https://teams.microsoft.com/"), /Teams meeting link/);
  });

  it("opens the web client directly, skipping the launcher page", () => {
    assert.equal(webClientUrl(MEETUP), "https://teams.microsoft.com/v2/?meetingjoin=true#/l/meetup-join/" + MEETUP.split("/l/meetup-join/")[1]);
    assert.equal(webClientUrl(MEET), "https://teams.microsoft.com/v2/?meetingjoin=true#/meet/123456789012?p=AbCdEf&anon=true");
    assert.equal(webClientUrl("https://teams.live.com/meet/9876543210123"), "https://teams.live.com/v2/?meetingjoin=true#/meet/9876543210123?anon=true");
  });

  it("publicId is short and publicUrl is the invite", () => {
    assert.equal(teams.publicId(MEET), "123456789012");
    assert.equal(teams.publicId(MEETUP), "OWUzMTIw");
    assert.equal(teams.publicUrl?.(MEETUP), MEETUP);
  });

  it("guest names keep to what Teams accepts (seen live: parentheses disable Join)", () => {
    assert.equal(teamsName("Recorder (Eric)"), "Recorder Eric");
    assert.equal(teamsName("Minutes bot - O'Brien_1@x."), "Minutes bot - O'Brien_1@x.");
    assert.equal(teamsName("(((  )))"), "Recorder");
  });

  it("finds an invite in free text, after Zoom", () => {
    assert.equal(teams.extractLink?.(`Join: <a href="${MEETUP.replace(/&/g, "&amp;")}">here</a>.`), MEETUP);
    assert.equal(findLink(`Teams ${MEET}. Zoom https://zoom.us/j/87093163922`), "https://zoom.us/j/87093163922");
    assert.equal(findLink(`Teams ${MEET}`), MEET);
    assert.equal(teams.extractLink?.("see https://teams.microsoft.com/ for help"), undefined);
  });
});

// The classifier on SYNTHETIC pages: the wording is a guess (nothing has been seen live, see teams.ts). Replace each case with saved
// HTML from CAPTURE_DEBUG=1 on the first real meeting.
import { existsSync } from "node:fs";
import { after, before } from "node:test";
import { chromium, type Browser } from "playwright";
import { pageAgent } from "../src/platforms/zoom.js";
import { MARKERS } from "../src/platforms/teams.js";

function skip(): string | false {
  if (existsSync(chromium.executablePath())) return false;
  if (process.env.CI) throw new Error("Playwright's Chromium is required in CI");
  return "Playwright Chromium not installed";
}

describe("teams page classifier (synthetic pages)", { skip: skip() }, () => {
  let browser: Browser;
  before(async () => { browser = await chromium.launch(); });
  after(async () => { await browser?.close(); });

  const cases: [string, string, string][] = [
    ["prejoin", `<input data-tid="prejoin-display-name-input"><button>Join now</button>`, "prejoin"],
    ["signed-in prejoin: no name box, just Join now (seen live)", `<h1>Meeting with Eric McNiece</h1><button data-tid="prejoin-cancel-button">Cancel</button><button data-tid="prejoin-join-button" aria-label="Join now">Join now</button><p>Teams doesn't have access to your mic</p>`, "prejoin"],
    ["lobby before the meeting starts (seen live 2026-12-03)", `<h1>Hi, Recorder. Someone will let you in when the meeting starts.</h1><p>ADP Meeting</p>`, "waiting"],
    ["lobby (wording seen live 2026-12-02)", `<h1>Hi, Recorder test. Someone will let you in shortly.</h1><p>ADP Meeting</p>`, "waiting"],
    ["lobby (guess)", `<p>Someone in the meeting should let you in soon.</p>`, "waiting"],
    ["in the meeting", `<button id="hangup-button">Leave</button><div>chat: the meeting has ended, I think</div>`, "in_meeting"],
    ["in the meeting, ended dialog", `<button id="hangup-button">Leave</button><div role="dialog">The meeting has ended</div>`, "ended"],
    ["in the meeting, reconnecting", `<button id="hangup-button">Leave</button><div role="alert">Reconnecting...</div>`, "reconnecting"],
    ["left", `<h1>You've left the meeting</h1>`, "ended"],
    ["guests refused", `<p>Anonymous users can't join this meeting.</p>`, "blocked"],
    ["bad link", `<p>We couldn't find that meeting.</p>`, "invalid"],
    ["nothing yet", `<div>Loading</div>`, "loading"],
  ];
  for (const [name, html, want] of cases) {
    it(name, async () => {
      const page = await browser.newPage();
      await page.addInitScript(pageAgent, MARKERS);
      await page.route("https://teams.test/**", (r) => r.fulfill({ contentType: "text/html", body: `<body>${html}</body>` }));
      await page.goto("https://teams.test/");
      assert.equal(await page.evaluate(() => (window as any).__ccClassify()), want);
      await page.close();
    });
  }
});
