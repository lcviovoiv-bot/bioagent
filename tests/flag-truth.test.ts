import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  evaluateFlags,
  FLAG_SNAPSHOT_DRIFT_KEYS,
  FLAG_TRUTH,
  type FlagReason,
  type FlagValue,
} from "../src/lib/agent/biomni/flag-truth";

type Fixture = {
  flags: Record<string, { key: string; value: FlagValue; reason: FlagReason }>;
  evaluated_at: string;
};

const fixture = JSON.parse(
  readFileSync(resolve("tests/fixtures/biomni-v2-flags-20261117.json"), "utf8"),
) as Fixture;

test("FLAG_TRUTH is the frozen capture: 27 keys, exact values and reasons, upstream order", () => {
  const entries = Object.values(fixture.flags);
  assert.equal(entries.length, 27);
  assert.equal(FLAG_TRUTH.length, 27);
  assert.deepEqual(
    FLAG_TRUTH.map((e) => ({ key: e.key, value: e.value, reason: e.reason })),
    entries.map((e) => ({ key: e.key, value: e.value, reason: e.reason })),
  );
});

test("FLAG_KEYS equals the upstream key set; the five drift keys are recorded, not served", async () => {
  const { FLAG_KEYS } = await import("../src/lib/agent/biomni/admin-contract");
  assert.equal(FLAG_KEYS.length, 27);
  assert.deepEqual([...FLAG_KEYS].sort(), Object.keys(fixture.flags).sort());
  assert.equal(FLAG_SNAPSHOT_DRIFT_KEYS.length, 5);
  for (const key of FLAG_SNAPSHOT_DRIFT_KEYS) {
    assert.ok(!(key in fixture.flags), `${key} must not be an upstream flag`);
  }
  // A count of 27 on both sides must not hide drift again.
  const overlap = FLAG_SNAPSHOT_DRIFT_KEYS.filter((key) => FLAG_KEYS.includes(key));
  assert.deepEqual(overlap, []);
});

test("evaluateFlags with no overrides reproduces the captured response", () => {
  const at = new Date(fixture.evaluated_at);
  const snapshot = evaluateFlags(undefined, at);
  // JS Date carries millisecond precision only; the capture string has
  // microseconds. Compare the instant plus the exact serialization contract,
  // not the raw string.
  assert.equal(Date.parse(snapshot.evaluated_at), Date.parse(fixture.evaluated_at));
  assert.equal(snapshot.evaluated_at, at.toISOString());
  assert.deepEqual(
    Object.keys(snapshot.flags).sort(),
    Object.keys(fixture.flags).sort(),
  );
  for (const [key, entry] of Object.entries(snapshot.flags)) {
    const expected = fixture.flags[key];
    assert.equal(entry.value, expected.value, `value mismatch for ${key}`);
    assert.equal(entry.reason, expected.reason, `reason mismatch for ${key}`);
    assert.equal(entry.key, key);
  }
});

test("an explicit override wins and upgrades the reason to configured", () => {
  const snapshot = evaluateFlags({ "agent-swarm": true, "max-profile-model": "test-model" });
  assert.equal(snapshot.flags["agent-swarm"].value, true);
  assert.equal(snapshot.flags["agent-swarm"].reason, "configured");
  assert.equal(snapshot.flags["max-profile-model"].value, "test-model");
  assert.equal(snapshot.flags["max-profile-model"].reason, "configured");
  // Untouched keys keep the frozen value and reason.
  assert.equal(snapshot.flags["prepaid-credits"].reason, "evaluated");
});

test("override keys outside the upstream set never leak into the body", () => {
  const snapshot = evaluateFlags({ "agent-runs.admission.global": { enabled: true }, junk: 1 });
  assert.deepEqual(Object.keys(snapshot.flags).sort(), Object.keys(fixture.flags).sort());
  assert.ok(!("agent-runs.admission.global" in snapshot.flags));
});

test("only boolean/string overrides are honoured", () => {
  const snapshot = evaluateFlags({ "agent-swarm": 1, "composer-suggestion": {} });
  assert.equal(snapshot.flags["agent-swarm"].value, false);
  assert.equal(snapshot.flags["agent-swarm"].reason, "evaluated");
  assert.equal(snapshot.flags["composer-suggestion"].value, false);
  assert.equal(snapshot.flags["composer-suggestion"].reason, "evaluated");
});

test("Map overrides work like plain objects (PlatformConfig rows)", () => {
  const snapshot = evaluateFlags(new Map([["session-search", false]]));
  assert.equal(snapshot.flags["session-search"].value, false);
  assert.equal(snapshot.flags["session-search"].reason, "configured");
});
