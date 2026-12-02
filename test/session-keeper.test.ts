/** The keeper's daily refresh: Zoom's only while a capture uses it; Teams' (optional) whenever a saved file exists. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { teamsLogin, zoomLogin, type LoginKind } from "../src/logins.js";
import { SessionKeeper, type CheckResult } from "../src/session.js";
import { tmpDir } from "./helpers.js";

function keeper(t: Parameters<typeof tmpDir>[0], kind: LoginKind, withFile: boolean) {
  const out = tmpDir(t), file = path.join(out, "auth.json");
  if (withFile) writeFileSync(file, JSON.stringify({ cookies: [], origins: [] }));
  const calls: string[] = [];
  const checker = async (_f: string, k: LoginKind): Promise<CheckResult> => { calls.push(k.id); return { state: "ok", detail: "signed in" }; };
  const k = new SessionKeeper({ auth: file, out, leadMs: 0, refreshMs: 1, preflightMs: 0, notifyUrl: null, kind, checker }, () => []);
  return { k, calls, tick: () => (k as unknown as { tick(): Promise<void> }).tick() };
}

describe("keeping a saved sign-in fresh", () => {
  it("refreshes a saved Teams sign-in daily even with no Teams capture scheduled", async (t) => {
    const { calls, tick } = keeper(t, teamsLogin, true);
    await tick();
    assert.deepEqual(calls, ["teams"]);
  });
  it("leaves Teams alone when there is nothing saved to keep (guests need no sign-in)", async (t) => {
    const { calls, tick } = keeper(t, teamsLogin, false);
    await tick();
    assert.deepEqual(calls, []);
  });
  it("still checks Zoom only while a capture uses it", async (t) => {
    const { calls, tick } = keeper(t, zoomLogin, true);
    await tick();
    assert.deepEqual(calls, []);
  });
});
