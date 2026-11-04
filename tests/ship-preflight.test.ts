import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runShipPreflight, type ShipPreflightConfig } from "../src/lib/ops/ship-preflight";

/**
 * The preflight decides whether a release may ship, so its failures must be
 * loud. These cases pin both directions: a healthy target passes, and every
 * broken piece (including a money path that accepts anonymous writes) fails.
 */
type Reply = { status: number } | "throw";
function fetchStub(routes: Record<string, Reply>) {
  const calls: string[] = [];
  const impl = async (input: string) => {
    const url = String(input);
    calls.push(url);
    const key = Object.keys(routes).find((route) => url.endsWith(route));
    const reply = key ? routes[key] : { status: 404 };
    if (reply === "throw") throw new Error("ECONNREFUSED");
    return new Response(null, { status: reply.status });
  };
  return { impl: impl as unknown as typeof fetch, calls };
}

const config: ShipPreflightConfig = {
  appUrl: "https://app.test",
  controlUrl: "https://control.test",
  serviceToken: "token-at-least-32-bytes-long-xxxxxxxx",
  timeoutMs: 500,
};

describe("ship preflight", () => {
  it("passes a healthy deployment", async () => {
    const { impl } = fetchStub({
      "/": { status: 200 },
      "/login": { status: 200 },
      "/api/wallet": { status: 401 },
      "/health": { status: 200 },
      "/v1/internal/wallets/00000000000": { status: 404 },
    });
    const result = await runShipPreflight(config, impl);
    assert.equal(result.ok, true, JSON.stringify(result.checks));
  });

  it("blocks the release when an anonymous wallet write is accepted", async () => {
    const { impl } = fetchStub({
      "/": { status: 200 },
      "/login": { status: 200 },
      "/api/wallet": { status: 200 },
      "/health": { status: 200 },
      "/v1/internal/wallets/00000000000": { status: 404 },
    });
    const result = await runShipPreflight(config, impl);
    assert.equal(result.ok, false);
    assert.equal(result.checks.find((c) => c.id === "app_anonymous_wallet_write_rejected")?.ok, false);
  });

  it("blocks the release when the service token is rejected", async () => {
    const { impl } = fetchStub({
      "/": { status: 200 },
      "/login": { status: 200 },
      "/api/wallet": { status: 401 },
      "/health": { status: 200 },
      "/v1/internal/wallets/00000000000": { status: 401 },
    });
    const result = await runShipPreflight(config, impl);
    assert.equal(result.ok, false);
    assert.equal(result.checks.find((c) => c.id === "control_service_token")?.ok, false);
    assert.equal(result.checks.find((c) => c.id === "control_service_token")?.detail, "401");
  });

  it("blocks the release when the control plane is down", async () => {
    const { impl } = fetchStub({
      "/": { status: 200 },
      "/login": { status: 200 },
      "/api/wallet": { status: 401 },
      "/health": "throw",
      "/v1/internal/wallets/00000000000": { status: 404 },
    });
    const result = await runShipPreflight(config, impl);
    assert.equal(result.ok, false);
    assert.equal(result.checks.find((c) => c.id === "control_health")?.ok, false);
  });

  it("fails closed when the control plane is not configured at all", async () => {
    const { impl } = fetchStub({
      "/": { status: 200 },
      "/login": { status: 200 },
      "/api/wallet": { status: 401 },
    });
    const result = await runShipPreflight({ ...config, controlUrl: null, serviceToken: null }, impl);
    assert.equal(result.ok, false);
    assert.equal(result.checks.find((c) => c.id === "control_configured")?.ok, false);
  });

  it("reports a 502 homepage as a failure rather than a warning", async () => {
    const { impl } = fetchStub({
      "/": { status: 502 },
      "/login": { status: 502 },
      "/api/wallet": { status: 401 },
      "/health": { status: 200 },
      "/v1/internal/wallets/00000000000": { status: 404 },
    });
    const result = await runShipPreflight(config, impl);
    assert.equal(result.ok, false);
    assert.equal(result.checks.find((c) => c.id === "app_home")?.detail, "502");
  });
});
