import { test } from "node:test";
import assert from "node:assert/strict";
import { envAutoStartDefault, resolveAutoStart } from "../src/lib/runtime/auto-mode";

test("the env default follows BIOGENIUS_CHAT_AUTO_START", () => {
  assert.equal(envAutoStartDefault({}), true);
  assert.equal(envAutoStartDefault({ BIOGENIUS_CHAT_AUTO_START: "1" }), true);
  assert.equal(envAutoStartDefault({ BIOGENIUS_CHAT_AUTO_START: "0" }), false);
});

test("a client boolean wins when the capability is on", () => {
  assert.equal(resolveAutoStart(false, true, true), false);
  assert.equal(resolveAutoStart(true, true, false), true);
});

test("a missing or non-boolean client value falls back to the env default", () => {
  assert.equal(resolveAutoStart(undefined, true, false), false);
  assert.equal(resolveAutoStart("true", true, false), false);
  assert.equal(resolveAutoStart(1, true, true), true);
});

test("a disabled capability ignores the client value entirely", () => {
  assert.equal(resolveAutoStart(true, false, false), false);
  assert.equal(resolveAutoStart(false, false, true), true);
});
