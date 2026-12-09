import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkLink, platformById, platformFor } from "../src/platforms/registry.js";
import { JOIN_TIMING, MARKERS, clickPoint, joinDelay, plainPasscode, planPointerClick, pointerPath, webClientUrl, zoom } from "../src/platforms/zoom.js";

describe("platform registry", () => {
  it("claims Zoom links and bare meeting IDs", () => {
    for (const l of ["https://zoom.us/j/87093163922", "https://us02web.zoom.us/w/87093163922?pwd=x",
                     "870 9316 3922", "870-9316-3922", "87093163922"]) {
      assert.equal(platformFor(l)?.id, "zoom", l);
    }
    assert.equal(platformById("zoom"), zoom);
  });

  it("refuses links no platform handles", () => {
    for (const l of ["https://evil.example/j/87093163922", "https://zoom.us.evil.example/j/87093163922",
                     "https://notzoom.us/j/87093163922", "javascript:alert(1)", "12345", ""]) {
      assert.throws(() => checkLink(l), /meeting link/, l);
    }
  });

  it("normalizes to https with a meeting ID", () => {
    assert.equal(checkLink(" 870 9316 3922 ").link, "87093163922");
    assert.equal(checkLink("https://zoom.us/j/87093163922?pwd=429539").link, "https://zoom.us/j/87093163922?pwd=429539");
    assert.throws(() => checkLink("http://zoom.us/j/87093163922"), /https/);
    assert.throws(() => checkLink("https://zoom.us/profile"), /meeting ID/);
  });

  it("publicId shows the meeting number, never the passcode", () => {
    assert.equal(zoom.publicId("https://zoom.us/j/87093163922?pwd=secret429539"), "87093163922");
    assert.equal(zoom.publicId("870 9316 3922"), "87093163922");
  });
});

describe("zoom links", () => {
  it("webClientUrl maps /j/, /w/ and bare IDs to the browser client", () => {
    assert.equal(webClientUrl("87093163922"), "https://app.zoom.us/wc/join/87093163922");
    assert.equal(webClientUrl("https://zoom.us/j/87093163922?pwd=429539"), "https://app.zoom.us/wc/join/87093163922?pwd=429539");
    assert.equal(webClientUrl("https://us02web.zoom.us/w/87093163922"), "https://app.zoom.us/wc/join/87093163922");
  });

  it("plainPasscode only returns short typed passcodes", () => {
    assert.equal(plainPasscode("https://zoom.us/j/1?pwd=429539"), "429539");
    assert.equal(plainPasscode("https://zoom.us/j/1?pwd=" + "a".repeat(32)), null);
    assert.equal(plainPasscode("https://zoom.us/j/1"), null);
    assert.equal(plainPasscode("not a url"), null);
  });
});

function distToSegment(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

describe("zoom join pointer", () => {
  it("join timing stays inside each range", () => {
    for (const range of Object.values(JOIN_TIMING)) {
      assert.ok(range[0] <= range[1], String(range));
      assert.ok(range[1] <= 3_000, String(range));
      assert.equal(joinDelay(range, () => 0), range[0]);
      assert.equal(joinDelay(range, () => 0.999999), range[1]);
    }
  });

  it("pointer path ends on the target and stays near the straight line", () => {
    const from = { x: 0, y: 0 };
    const to = { x: 900, y: 400 };
    const straight = pointerPath(from, to, () => 0.5);
    assert.equal(straight.length >= 6 && straight.length <= 22, true);
    assert.deepEqual(straight.at(-1), to);
    for (const p of straight) assert.ok(distToSegment(p, from, to) <= 1, JSON.stringify(p));
    const bowed = pointerPath(from, to, () => 0);
    assert.deepEqual(bowed.at(-1), to);
    const bow = Math.min(72, Math.hypot(to.x, to.y) * 0.22);
    for (const p of bowed) assert.ok(distToSegment(p, from, to) <= bow + 1, JSON.stringify(p));
    assert.deepEqual(pointerPath({ x: 10, y: 10 }, { x: 11, y: 10 }, () => 0.2), [{ x: 11, y: 10 }]);
  });

  it("a join click presses inside the control after moving there", () => {
    const box = { x: 400, y: 500, width: 160, height: 40 };
    const plan = planPointerClick({ x: 0, y: 0 }, box, () => 0.25);
    assert.ok(plan.at.x >= box.x && plan.at.x <= box.x + box.width, String(plan.at.x));
    assert.ok(plan.at.y >= box.y && plan.at.y <= box.y + box.height, String(plan.at.y));
    const kinds = plan.acts.map((a) => a.kind);
    assert.equal(kinds[0], "wait");
    assert.ok(kinds.includes("move"));
    assert.deepEqual(kinds.slice(-3), ["down", "wait", "up"]);
    const moves = plan.acts.filter((a) => a.kind === "move");
    assert.deepEqual(moves.at(-1), { kind: "move", x: plan.at.x, y: plan.at.y });
    const downAt = kinds.indexOf("down");
    assert.ok(kinds.slice(0, downAt).includes("move"));
    // Edges of the box stay inside it for both ends of the random draw.
    for (const r of [0, 0.999999]) {
      const p = clickPoint(box, () => r);
      assert.ok(p.x >= box.x && p.x < box.x + box.width, JSON.stringify(p));
      assert.ok(p.y >= box.y && p.y < box.y + box.height, JSON.stringify(p));
    }
  });

});

describe("MARKERS", () => {
  const re = (s: string) => new RegExp(s, "i");
  it("ended matches meetings and webinars", () => {
    for (const t of ["This meeting has been ended by host", "This webinar has been ended by host",
                     "The meeting is over", "The host has removed you from this meeting",
                     "This webinar is no longer available"]) {
      assert.match(t, re(MARKERS.ended), t);
    }
    assert.doesNotMatch("The meeting will begin soon", re(MARKERS.ended));
  });

  it("recording notice: OK is clickable, leave never is", () => {
    assert.match("OK", re(MARKERS.recordingNoticeOk));
    assert.match("Got it", re(MARKERS.recordingNoticeOk));
    assert.doesNotMatch("Leave meeting", re(MARKERS.recordingNoticeOk));
    assert.match("Leave meeting", re(MARKERS.recordingNoticeNever));
  });
});
