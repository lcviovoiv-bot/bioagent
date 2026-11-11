import { test } from "node:test";
import assert from "node:assert/strict";
import { capabilityAllowed, capabilityDeniedBody } from "../src/lib/runtime/capability-gate";

test("all three gated capabilities default to allowed", () => {
  for (const name of ["apps", "cloudStorage", "hpcPipelines"] as const) {
    assert.equal(capabilityAllowed(name, {}), true, name);
  }
});

test("each capability can be switched off independently", () => {
  assert.equal(capabilityAllowed("apps", { ENABLE_APPS: "false" }), false);
  assert.equal(capabilityAllowed("cloudStorage", { ENABLE_CLOUD_STORAGE: "0" }), false);
  assert.equal(capabilityAllowed("hpcPipelines", { USE_HPC_PIPELINES: "no" }), false);
  // Switching one off must not touch the others.
  assert.equal(capabilityAllowed("cloudStorage", { ENABLE_APPS: "false" }), true);
});

test("the denial payload names the capability and is stable", () => {
  assert.deepEqual(capabilityDeniedBody("cloudStorage"), {
    error: "capability_disabled",
    capability: "cloudStorage",
  });
  assert.deepEqual(capabilityDeniedBody("hpcPipelines"), {
    error: "capability_disabled",
    capability: "hpcPipelines",
  });
});
