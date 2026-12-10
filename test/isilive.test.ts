/**
 * eScribe's recorded video (platforms/isilive.ts): the stand-alone player page
 * (fixture saved from Langford's 2026-11-02 inaugural meeting, 2026-12-04),
 * the HLS address built from it, the session's states and the feed's use of
 * the link. No network: the page comes from a fake fetch.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { archiveLinks } from "../src/feeds/parsers/escribe.js";
import type { DetectedMeeting } from "../src/feeds/types.js";
import { IsiLiveSession, isilive, playlistUrl, recordingOf, refOf } from "../src/platforms/isilive.js";
import { platformFor, isArchive, findLink } from "../src/platforms/registry.js";

const PAGE = readFileSync(path.resolve("test/fixtures/isilive/standalone-player.html"), "utf8");
const LINK = "https://pub-langford.escribemeetings.com/Players/ISIStandAlonePlayer.aspx?Id=e8663643-8d9d-4d4d-9847-f7cdb8dc6f5d";

describe("isilive platform", () => {
  it("claims only a city's eScribe stand-alone player link over https", () => {
    assert.deepEqual(refOf(LINK), { host: "pub-langford.escribemeetings.com", id: "e8663643-8d9d-4d4d-9847-f7cdb8dc6f5d" });
    assert.equal(platformFor(LINK)?.id, "isilive");
    assert.equal(isArchive(LINK), true);
    for (const bad of [
      LINK.replace("https:", "http:"), LINK.replace("pub-langford.escribemeetings.com", "evil.example.com"),
      LINK.replace("pub-langford.", "pub-langford.evil."), "https://u:p@pub-langford.escribemeetings.com/Players/ISIStandAlonePlayer.aspx?Id=e8663643-8d9d-4d4d-9847-f7cdb8dc6f5d",
      LINK.replace(/Id=.*/, "Id=nope"), "https://pub-langford.escribemeetings.com/Meeting.aspx?Id=e8663643-8d9d-4d4d-9847-f7cdb8dc6f5d",
    ]) assert.equal(isilive.match(bad), false, bad);
    assert.equal(isilive.normalize(LINK + "&lang=English"), LINK);
    assert.equal(findLink(`Watch: ${LINK}&amp;x=1 thanks`), LINK);
  });

  it("reads the client and file from the real page and builds ISI's HLS address", () => {
    const rec = recordingOf(PAGE)!;
    assert.deepEqual(rec, { client: "langford", file: "GMT20261103-013353_Recording_1280x720.mp4" });
    assert.equal(playlistUrl(rec), "https://sp2hls.isilive.ca/hls/file/langford/GMT20261103-013353_Recording_1280x720.mp4/index.m3u8");
    assert.equal(recordingOf("<div></div>"), null);
    for (const file of ["../x.mp4", "/abs.mp4", "a\\b.mp4", "a.mp4/../b.mp4", "notvideo.txt", "x".repeat(300) + ".mp4"]) {
      assert.equal(recordingOf(`<div data-client_id="langford" data-file_name="${file}"></div>`), null, file);
    }
    assert.equal(recordingOf(`<div data-client_id="a b" data-file_name="x.mp4"></div>`), null);
    // Spaces and symbols in a file name are encoded, slashes between folders kept.
    assert.equal(playlistUrl({ client: "c", file: "dir/My File #1.mp4" }), "https://sp2hls.isilive.ca/hls/file/c/dir/My%20File%20%231.mp4/index.m3u8");
  });

  it("a session: the page names a recording -> in_meeting and a copy-once stream input; no recording -> invalid; errors keep trying", async () => {
    const seen: string[] = [];
    const ok = new IsiLiveSession(refOf(LINK)!, { fetchPage: async (u) => { seen.push(u); return { status: 200, url: u, body: PAGE }; } });
    const changes: string[] = [];
    ok.onChange = (s) => changes.push(s);
    await ok.open();
    assert.equal(await ok.state(), "in_meeting");
    assert.deepEqual(changes, ["in_meeting"]);
    assert.deepEqual(seen, [LINK]);
    const input = ok.input();
    assert.equal(input.kind, "stream");
    assert.equal(input.once, true);
    assert.ok(input.args.includes("https://sp2hls.isilive.ca/hls/file/langford/GMT20261103-013353_Recording_1280x720.mp4/index.m3u8"));
    await ok.state();
    assert.equal(seen.length, 1, "a finished file is not asked about again");

    const none = new IsiLiveSession(refOf(LINK)!, { fetchPage: async (u) => ({ status: 200, url: u, body: "<html></html>" }) });
    await none.open();
    assert.equal(await none.state(), "invalid");
    assert.throws(() => none.input(), /no video/);

    const gone = new IsiLiveSession(refOf(LINK)!, { fetchPage: async (u) => ({ status: 404, url: u, body: "" }) });
    await gone.open();
    assert.equal(await gone.state(), "invalid");

    const off = new IsiLiveSession(refOf(LINK)!, { fetchPage: async () => ({ status: 200, url: "https://elsewhere.example.com/x", body: PAGE }) });
    await off.open();
    assert.equal(await off.state(), "invalid", "redirected off eScribe");

    const down = new IsiLiveSession(refOf(LINK)!, { fetchPage: async () => { throw new Error("offline"); } });
    await down.open();
    assert.equal(await down.state(), "loading");
  });

  it("the feed makes a finished meeting's published video its link, but never replaces a link or touches a future or cancelled meeting", () => {
    const base = (o: Partial<DetectedMeeting>): DetectedMeeting => ({ externalId: "x", title: "t", start: new Date("2026-11-02T20:00:00Z"), ...o });
    const now = new Date("2026-12-04T00:00:00Z");
    const past = base({ streamUrl: LINK });
    const zoom = base({ streamUrl: LINK, link: "https://zoom.us/j/84342909811" });
    const future = base({ streamUrl: LINK, start: new Date("2026-12-10T00:00:00Z") });
    const cancelled = base({ streamUrl: LINK, cancelled: true });
    const live = base({ streamUrl: "https://pub-langford.escribemeetings.com/VideoStream.aspx?Id=e8663643-8d9d-4d4d-9847-f7cdb8dc6f5d" });
    archiveLinks([past, zoom, future, cancelled, live], now);
    assert.equal(past.link, LINK);
    assert.equal(zoom.link, "https://zoom.us/j/84342909811");
    assert.equal(future.link, undefined);
    assert.equal(cancelled.link, undefined);
    assert.equal(live.link, undefined);
  });
});
