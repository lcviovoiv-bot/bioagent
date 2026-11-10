import assert from "node:assert/strict";
import { test } from "node:test";
import { isTransientModelError } from "../src/lib/agent/model-retry";

test("retries timeouts, 429/5xx, and worker unreachability", () => {
  assert.equal(isTransientModelError({ code: "ETIMEDOUT" }), true);
  assert.equal(isTransientModelError({ code: "ECONNRESET" }), true);
  assert.equal(isTransientModelError({ status: 429 }), true);
  assert.equal(isTransientModelError({ status: 503 }), true);
  assert.equal(isTransientModelError({ message: "worker_unreachable" }), true);
  assert.equal(isTransientModelError({ message: "fetch failed" }), true);
  assert.equal(isTransientModelError({ name: "TimeoutError", message: "The operation was aborted due to timeout" }), true);
});

test("does not retry permanent model or user errors", () => {
  assert.equal(isTransientModelError(null), false);
  assert.equal(isTransientModelError("timeout"), false);
  assert.equal(isTransientModelError({ message: "invalid api key" }), false);
  assert.equal(isTransientModelError({ status: 401, message: "Unauthorized" }), false);
  assert.equal(isTransientModelError({ message: "DSML parameter syntax error" }), false);
});
