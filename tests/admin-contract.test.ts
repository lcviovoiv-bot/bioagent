import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ADMIN_ENTRIES,
  CAPABILITY_DISCIPLINES,
  CAPABILITY_FIELDS,
  CAPABILITY_IDS,
  FLAG_KEYS,
  PROBE_TALLY,
  ROUND51_CONTRACT,
  checkCapabilitySnapshot,
  checkFlagSnapshot,
  isEndpointVerified,
  observeGetRejected,
  probeOutcomeFromStatus,
  validateAdminEntries,
} from "../src/lib/agent/biomni/admin-contract";

describe("frozen round-51 counts", () => {
  it("pins 28 admin entries, 84 capabilities, 15 fields, 11 disciplines, 27 flags", () => {
    assert.equal(ADMIN_ENTRIES.length, ROUND51_CONTRACT.adminEntries);
    assert.equal(CAPABILITY_IDS.length, ROUND51_CONTRACT.capabilities);
    assert.equal(CAPABILITY_FIELDS.length, ROUND51_CONTRACT.capabilityFields);
    assert.equal(CAPABILITY_DISCIPLINES.length, ROUND51_CONTRACT.capabilityDisciplines);
    assert.equal(FLAG_KEYS.length, ROUND51_CONTRACT.flags);
    assert.equal(ROUND51_CONTRACT.adminEntries, 28);
    assert.equal(ROUND51_CONTRACT.capabilities, 84);
    assert.equal(ROUND51_CONTRACT.flags, 27);
  });

  it("keeps capability ids unique and flag keys unique", () => {
    assert.equal(new Set(CAPABILITY_IDS).size, CAPABILITY_IDS.length);
    assert.equal(new Set(FLAG_KEYS).size, FLAG_KEYS.length);
  });
});

describe("probeOutcomeFromStatus (GET 405 vs POST verified)", () => {
  it("maps a GET 405 to method_not_allowed, never ok/verified", () => {
    assert.equal(probeOutcomeFromStatus(405), "method_not_allowed");
    assert.equal(probeOutcomeFromStatus(200), "ok");
    assert.equal(probeOutcomeFromStatus(403), "forbidden");
    assert.equal(probeOutcomeFromStatus(404), "not_found");
    assert.equal(probeOutcomeFromStatus(422), "unprocessable");
    assert.equal(probeOutcomeFromStatus(null), "network_error");
    assert.equal(probeOutcomeFromStatus(500), "unverified");
  });

  it("only treats an explicit 200 as a verified endpoint", () => {
    assert.equal(isEndpointVerified({ endpoint: "/x", method: "GET", outcome: "ok" }), true);
    assert.equal(isEndpointVerified({ endpoint: "/x", method: "GET", outcome: "method_not_allowed" }), false);
    assert.equal(isEndpointVerified({ endpoint: "/x", method: "POST", outcome: "forbidden" }), false);
  });

  it("records a GET rejection without ever implying a working mutation", () => {
    const obs = observeGetRejected("/v1/admin/credits", 405);
    assert.equal(obs.getOutcome, "method_not_allowed");
    assert.equal(obs.mutationVerification, "unverified");
  });

  it("pins the round-51 probe tally as a frozen fact", () => {
    assert.equal(PROBE_TALLY.total, 80);
    assert.equal(PROBE_TALLY.methodNotAllowed, 10);
    assert.equal(PROBE_TALLY.notFound, 55);
  });
});

describe("validateAdminEntries", () => {
  it("accepts the frozen 28-entry list", () => {
    assert.deepEqual(validateAdminEntries([...ADMIN_ENTRIES]), { ok: true, errors: [] });
  });

  it("rejects a wrong count or a duplicate id", () => {
    const short = ADMIN_ENTRIES.slice(0, 27);
    assert.equal(validateAdminEntries([...short]).ok, false);
    const dup = [...ADMIN_ENTRIES.slice(0, 27), ADMIN_ENTRIES[0]];
    const dupResult = validateAdminEntries(dup);
    assert.equal(dupResult.ok, false);
    assert.ok(dupResult.errors.some((e) => e.includes("duplicate")));
  });
});

describe("checkCapabilitySnapshot", () => {
  it("accepts the exact frozen snapshot", () => {
    assert.deepEqual(checkCapabilitySnapshot({ ids: [...CAPABILITY_IDS], fields: [...CAPABILITY_FIELDS], disciplines: [...CAPABILITY_DISCIPLINES] }), { ok: true, errors: [] });
  });

  it("rejects a report that claims 29 flags-worth of drift in capabilities", () => {
    const missing = CAPABILITY_IDS.slice(1); // drop one
    const result = checkCapabilitySnapshot({ ids: missing });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.includes("missing capabilities")));
  });
});

describe("checkFlagSnapshot", () => {
  it("accepts the exact 27-key snapshot", () => {
    assert.deepEqual(checkFlagSnapshot([...FLAG_KEYS]), { ok: true, errors: [] });
  });

  it("rejects the report's wrong count of 29 flags", () => {
    const padded = [...FLAG_KEYS, "fake-flag-a", "fake-flag-b"];
    const result = checkFlagSnapshot(padded);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.includes("unexpected flags")));
  });
});
