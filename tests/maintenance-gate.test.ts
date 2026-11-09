import { test } from "node:test";
import assert from "node:assert/strict";
import { maintenanceActive, maintenanceDeniedBody } from "../src/lib/runtime/maintenance-gate";

test("writes are open when no maintenance switch is set", () => {
  assert.equal(maintenanceActive({}), false);
  assert.equal(maintenanceActive({ MAINTENANCE_MESSAGE: "planned work" }), false);
});

test("the usual truthy spellings close writes", () => {
  for (const value of ["1", "true", "TRUE", " yes ", "on"]) {
    assert.equal(maintenanceActive({ MAINTENANCE_MODE: value }), true, value);
  }
});

test("non-truthy values keep writes open", () => {
  for (const value of ["", "0", "false", "off", "maybe"]) {
    assert.equal(maintenanceActive({ MAINTENANCE_MODE: value }), false, value);
  }
});

test("the Biomni NEXT_PUBLIC name also closes writes", () => {
  assert.equal(maintenanceActive({ NEXT_PUBLIC_MAINTENANCE_MODE: "true" }), true);
  // The plain name still wins when both are present.
  assert.equal(maintenanceActive({ NEXT_PUBLIC_MAINTENANCE_MODE: "true", MAINTENANCE_MODE: "false" }), false);
});

test("the denial payload is stable", () => {
  assert.deepEqual(maintenanceDeniedBody(), { error: "maintenance_mode" });
});

test("a malformed environment never throws", () => {
  assert.doesNotThrow(() => maintenanceActive({ MAINTENANCE_MODE: "\u0000", MAINTENANCE_END_TIME: "??" }));
});
