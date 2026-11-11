import assert from "node:assert/strict";
import { test } from "node:test";
import { a1MissingPathMessage } from "../src/lib/agent/biomni/a1-config-diagnostics";

test("A1 configuration diagnostics distinguish missing connections without exposing raw errors", () => {
  assert.match(a1MissingPathMessage(new Error("a1_kernel_configuration_unavailable"), "en") ?? "", /kernel connection/);
  assert.match(a1MissingPathMessage(new Error("a1_worker_configuration_unavailable"), "zh") ?? "", /执行服务连接/);
  assert.equal(a1MissingPathMessage(new Error("request failed at secret-endpoint"), "en"), undefined);
  assert.equal(a1MissingPathMessage("a1_kernel_configuration_unavailable", "en"), undefined);
});
