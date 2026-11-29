/**
 * The saved Zoom session: a unique temp file, and a window closed early
 * does not replace a working login.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { replaceSavedLogin, saveStorageState } from "../src/login.js";
import { tmpDir } from "./helpers.js";

describe("saved Zoom login", () => {
  it("writes through a temp name of its own, so a leftover shared temp file is not what gets renamed", (t) => {
    const file = path.join(tmpDir(t), "zoom-auth.json");
    writeFileSync(file + ".tmp", "NOT JSON {{{");
    saveStorageState(file, { cookies: [{ name: "z" }] });
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { cookies: [{ name: "z" }] });
    assert.equal(readFileSync(file + ".tmp", "utf8"), "NOT JSON {{{");
  });

  it("replaces the file only after sign-in is detected", () => {
    assert.equal(replaceSavedLogin(true), true);
    assert.equal(replaceSavedLogin(false), false);
  });
});
