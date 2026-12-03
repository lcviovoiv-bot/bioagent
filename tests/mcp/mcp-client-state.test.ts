/**
 * The three behaviours that are easy to get subtly wrong, tested in isolation:
 * the `requires_reauthorization` union, monotonic re-authorization, and the
 * `server_id: null` state.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { registryKeyFromServerId, serverIdFor } from "../../src/lib/mcp/ids";
import {
  connectorRowState,
  emptyState,
  isExpired,
  mergeDiscoveredTools,
  mergeServers,
  normalizeToolPatch,
  preflight,
  reauthCompleted,
  requiresReauthorization,
  type McpStateRow,
} from "../../src/lib/mcp/state";
import { BUILTIN_SERVERS } from "../../src/lib/mcp/catalog";

const entry = BUILTIN_SERVERS[0];

function state(patch: Partial<McpStateRow> = {}): McpStateRow {
  return { ...emptyState(entry.registryKey), ...patch };
}

describe("server_id handle", () => {
  it("round-trips a registry key", () => {
    assert.equal(registryKeyFromServerId(serverIdFor("linear")), "linear");
    assert.equal(registryKeyFromServerId(serverIdFor("custom:abc12345")), "custom:abc12345");
  });

  it("refuses anything that is not a well-formed handle", () => {
    for (const bad of ["", "github", "srv_", "srv_!!!!", "srv_AAAA", "srv_".concat("A".repeat(300))]) {
      assert.equal(registryKeyFromServerId(bad), null, bad);
    }
  });
});

describe("requires_reauthorization is a union, not a choice", () => {
  it("is true from the stored flag alone", () => {
    assert.equal(requiresReauthorization({ flag: true, serverId: "srv_x", preflightFailedIds: new Set() }), true);
  });

  it("is true from preflight alone", () => {
    assert.equal(requiresReauthorization({ flag: false, serverId: "srv_x", preflightFailedIds: new Set(["srv_x"]) }), true);
  });

  it("is false only when both are quiet", () => {
    assert.equal(requiresReauthorization({ flag: false, serverId: "srv_x", preflightFailedIds: new Set(["srv_y"]) }), false);
  });

  it("never matches a null server_id against preflight", () => {
    assert.equal(requiresReauthorization({ flag: false, serverId: null, preflightFailedIds: new Set(["srv_x"]) }), false);
  });
});

describe("re-authorization completes only when the timestamp moves", () => {
  const previous = "2026-11-30T10:00:00.000Z";

  it("is false for an already-connected row with an unchanged timestamp", () => {
    assert.equal(
      reauthCompleted(previous, { connected: true, connection_updated_at: previous }),
      false,
      "a live connection must not read as a fresh authorization",
    );
  });

  it("is true only for a strictly newer timestamp", () => {
    assert.equal(reauthCompleted(previous, { connected: true, connection_updated_at: "2026-11-30T10:00:01.000Z" }), true);
    assert.equal(reauthCompleted(previous, { connected: true, connection_updated_at: "2026-11-30T09:59:59.000Z" }), false);
  });

  it("is false when the row is not connected or the timestamp is unusable", () => {
    assert.equal(reauthCompleted(previous, { connected: false, connection_updated_at: "2026-12-01T00:00:00.000Z" }), false);
    assert.equal(reauthCompleted(previous, { connected: true, connection_updated_at: null }), false);
    assert.equal(reauthCompleted(previous, { connected: true, connection_updated_at: "not-a-date" }), false);
  });

  it("accepts the first ever timestamp when there was none before", () => {
    assert.equal(reauthCompleted(null, { connected: true, connection_updated_at: "2026-11-30T10:00:00.000Z" }), true);
  });
});

describe("registry ∩ connections", () => {
  it("lists a catalog entry as Not enabled with a null server_id", () => {
    const [server] = mergeServers({ entries: [entry], states: [], credentials: new Map(), preflightFailedIds: new Set() });
    assert.equal(server.server_id, null);
    assert.equal(server.enabled, false);
    assert.equal(server.connected, false);
    assert.equal(server.registry_key, entry.registryKey);
    assert.equal(server.transport, "http");
  });

  it("assigns a handle once enabled", () => {
    const [server] = mergeServers({
      entries: [entry],
      states: [state({ enabled: true })],
      credentials: new Map(),
      preflightFailedIds: new Set(),
    });
    assert.equal(server.server_id, serverIdFor(entry.registryKey));
    assert.equal(server.enabled, true);
  });

  it("treats a connection as proof of enablement", () => {
    const [server] = mergeServers({
      entries: [entry],
      states: [state({ enabled: false, connected: true, accountLabel: "octocat" })],
      credentials: new Map(),
      preflightFailedIds: new Set(),
    });
    assert.equal(server.enabled, true);
    assert.equal(server.connected, true);
    assert.equal(server.account_label, "octocat");
  });

  it("hides the account label once disconnected", () => {
    const [server] = mergeServers({
      entries: [entry],
      states: [state({ enabled: true, connected: false, accountLabel: "stale" })],
      credentials: new Map(),
      preflightFailedIds: new Set(),
    });
    assert.equal(server.account_label, "");
  });

  it("includes the exact upstream field set and nothing else", () => {
    const [server] = mergeServers({ entries: [entry], states: [], credentials: new Map(), preflightFailedIds: new Set() });
    const keys = Object.keys(server).sort();
    assert.deepEqual(keys, [
      "account_label",
      "auth_mode",
      "connected",
      "description",
      "display_name",
      "enabled",
      "registry_key",
      "requires_reauthorization",
      "server_id",
      "transport",
    ]);
    // Fields the upstream capture proves absent (INV-04 E1-3).
    for (const absent of ["id", "name", "status", "tools_count"]) {
      assert.equal(absent in server, false, absent);
    }
  });
});

describe("preflight", () => {
  const now = new Date("2026-11-30T12:00:00.000Z");

  it("reports a connected row whose credential expired", () => {
    const connectors = preflight({
      entries: [entry],
      states: [state({ enabled: true, connected: true })],
      credentials: new Map([[entry.registryKey, { updatedAt: now, expiresAt: new Date("2026-11-30T11:00:00.000Z") }]]),
      now,
    });
    assert.equal(connectors.length, 1);
    assert.equal(connectors[0].reason, "expired_credential");
    assert.equal(connectors[0].server_id, serverIdFor(entry.registryKey));
  });

  it("reports a connected row whose credential is gone", () => {
    const connectors = preflight({
      entries: [entry],
      states: [state({ enabled: true, connected: true })],
      credentials: new Map(),
      now,
    });
    assert.equal(connectors[0].reason, "missing_credential");
  });

  it("reports the server flag as its own reason", () => {
    const connectors = preflight({
      entries: [entry],
      states: [state({ enabled: true, connected: true, requiresReauthorization: true })],
      credentials: new Map([[entry.registryKey, { updatedAt: now, expiresAt: null }]]),
      now,
    });
    assert.equal(connectors[0].reason, "server_flagged");
  });

  it("says nothing about healthy or disabled rows", () => {
    assert.deepEqual(preflight({ entries: [entry], states: [], credentials: new Map(), now }), []);
    assert.deepEqual(
      preflight({
        entries: [entry],
        states: [state({ enabled: true, connected: true })],
        credentials: new Map([[entry.registryKey, { updatedAt: now, expiresAt: new Date("2027-01-01T00:00:00.000Z") }]]),
        now,
      }),
      [],
    );
  });

  it("treats a credential with no stated expiry as valid", () => {
    assert.equal(isExpired({ updatedAt: now, expiresAt: null }, now), false);
  });
});

describe("tool patches", () => {
  it("accepts the object form the capture shows", () => {
    const result = normalizeToolPatch({ tools: [{ name: "search_issues", enabled: false }, { name: "read_file", enabled: true }] });
    assert.ok(result.ok);
    assert.deepEqual(result.tools, [
      { name: "search_issues", enabled: false },
      { name: "read_file", enabled: true },
    ]);
  });

  it("accepts a bare array", () => {
    const result = normalizeToolPatch([{ name: "a" }, { name: "b", enabled: false }]);
    assert.ok(result.ok);
    assert.deepEqual(result.tools, [
      { name: "a", enabled: true },
      { name: "b", enabled: false },
    ]);
  });

  it("treats a string list as an enable-allowlist", () => {
    const result = normalizeToolPatch({ tools: ["a", "b"] });
    assert.ok(result.ok);
    assert.deepEqual(result.tools, [
      { name: "a", enabled: true },
      { name: "b", enabled: true },
    ]);
  });

  it("de-duplicates by name, last entry winning", () => {
    const result = normalizeToolPatch({ tools: [{ name: "a", enabled: true }, { name: "a", enabled: false }] });
    assert.ok(result.ok);
    assert.deepEqual(result.tools, [{ name: "a", enabled: false }]);
  });

  it("rejects malformed shapes, names and flags", () => {
    assert.deepEqual(normalizeToolPatch({ tools: "nope" }), { ok: false, error: "tools_must_be_an_array" });
    assert.deepEqual(normalizeToolPatch({ tools: [{ name: "" }] }), { ok: false, error: "invalid_tool_name" });
    assert.deepEqual(normalizeToolPatch({ tools: [{ name: "a", enabled: "yes" }] }), { ok: false, error: "invalid_tool_enabled" });
    assert.deepEqual(normalizeToolPatch({ tools: [42] }), { ok: false, error: "invalid_tool_entry" });
    assert.deepEqual(normalizeToolPatch(undefined), { ok: false, error: "tools_must_be_an_array" });
  });
});

describe("tool discovery merge", () => {
  it("keeps user choices for surviving names and enables new ones", () => {
    const merged = mergeDiscoveredTools(
      [{ name: "keep_off", enabled: false }, { name: "dropped", enabled: true }],
      ["keep_off", "brand_new"],
    );
    assert.deepEqual(merged, [
      { name: "keep_off", enabled: false },
      { name: "brand_new", enabled: true },
    ]);
  });

  it("drops duplicates and invalid names", () => {
    assert.deepEqual(mergeDiscoveredTools([], ["a", "a", "bad name"]), [{ name: "a", enabled: true }]);
  });
});

describe("row rendering state", () => {
  it("follows the upstream priority", () => {
    const base = { enabled: true, server_id: "srv_x", requires_reauthorization: false, connected: false, auth_mode: "dcr" };
    assert.equal(connectorRowState({ ...base, enabled: false }), "not_enabled");
    assert.equal(connectorRowState({ ...base, server_id: null }), "not_enabled");
    assert.equal(connectorRowState({ ...base, requires_reauthorization: true, connected: true }), "reconnect");
    assert.equal(connectorRowState({ ...base, connected: true }), "connected");
    assert.equal(connectorRowState({ ...base, auth_mode: "pat" }), "in_settings");
    assert.equal(connectorRowState(base), "connect");
  });

  it("never offers Connect to a pat connector", () => {
    for (const connected of [true, false]) {
      const state = connectorRowState({
        enabled: true,
        server_id: "srv_pat",
        requires_reauthorization: false,
        connected,
        auth_mode: "pat",
      });
      assert.notEqual(state, "connect");
    }
  });
});
