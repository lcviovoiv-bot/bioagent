import { test } from "node:test";
import assert from "node:assert/strict";
import { readMaintenanceConfig } from "../src/lib/runtime/maintenance";

test("maintenance is off when nothing is configured", () => {
  assert.deepEqual(readMaintenanceConfig({}), { enabled: false, message: null, endTime: null });
});

test("only explicit truthy modes enable the notice", () => {
  for (const value of ["1", "true", "TRUE", " yes ", "on"]) {
    assert.equal(readMaintenanceConfig({ MAINTENANCE_MODE: value }).enabled, true, value);
  }
  for (const value of ["", "0", "false", "off", "maybe", "2"]) {
    assert.equal(readMaintenanceConfig({ MAINTENANCE_MODE: value }).enabled, false, value);
  }
});

test("message is trimmed and blank becomes null", () => {
  assert.equal(readMaintenanceConfig({ MAINTENANCE_MESSAGE: "  upgrade in progress  " }).message, "upgrade in progress");
  assert.equal(readMaintenanceConfig({ MAINTENANCE_MESSAGE: "   " }).message, null);
});

test("end time is echoed only when it parses", () => {
  assert.equal(
    readMaintenanceConfig({ MAINTENANCE_END_TIME: "2026-11-10T02:00:00.000Z" }).endTime,
    "2026-11-10T02:00:00.000Z",
  );
  assert.equal(readMaintenanceConfig({ MAINTENANCE_END_TIME: "tomorrow-ish" }).endTime, null);
  assert.equal(readMaintenanceConfig({ MAINTENANCE_END_TIME: "   " }).endTime, null);
});

test("a malformed config never throws", () => {
  assert.doesNotThrow(() =>
    readMaintenanceConfig({
      MAINTENANCE_MODE: "???",
      MAINTENANCE_MESSAGE: "\u0000",
      MAINTENANCE_END_TIME: "not a date",
    }),
  );
});

test("Biomni NEXT_PUBLIC names work as a fallback and lose to the plain names", () => {
  assert.deepEqual(
    readMaintenanceConfig({
      NEXT_PUBLIC_MAINTENANCE_MODE: "true",
      NEXT_PUBLIC_MAINTENANCE_MESSAGE: "from the public name",
      NEXT_PUBLIC_MAINTENANCE_END_TIME: "2026-11-10T02:00:00Z",
    }),
    { enabled: true, message: "from the public name", endTime: "2026-11-10T02:00:00Z" },
  );
  const mixed = readMaintenanceConfig({
    NEXT_PUBLIC_MAINTENANCE_MODE: "false",
    MAINTENANCE_MODE: "on",
    NEXT_PUBLIC_MAINTENANCE_MESSAGE: "public",
    MAINTENANCE_MESSAGE: "ops",
  });
  assert.deepEqual(mixed, { enabled: true, message: "ops", endTime: null });
});
