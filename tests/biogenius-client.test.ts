import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BIOGENIUS_GATEWAY_TOKEN_HEADER,
  biogeniusGatewayConfigured,
  biogeniusHealth,
  biogeniusPlan,
  biogeniusStatus,
  biogeniusStop,
  planSteps,
} from "../src/lib/biogenius/client";

type RecordedCall = { url: string; init: RequestInit | undefined };

const envKeys = ["BIOGENIUS_GATEWAY", "BIOGENIUS_GATEWAY_TOKEN", "BIOGENIUS_GATEWAY_TEST_MODE"] as const;
const savedEnv: Partial<Record<(typeof envKeys)[number], string | undefined>> = {};
const recorded: RecordedCall[] = [];
const realFetch = globalThis.fetch;

function setEnv(key: (typeof envKeys)[number], value: string | undefined) {
  if (!(key in savedEnv)) savedEnv[key] = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

/** Install a fetch stub that records calls and answers JSON like the gateway. */
function stubFetch(responder: (url: string, init: RequestInit | undefined) => Record<string, unknown>) {
  recorded.length = 0;
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const call = { url: String(url), init };
    recorded.push(call);
    const body = responder(call.url, init);
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of envKeys) {
    if (key in savedEnv) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
      delete savedEnv[key];
    }
  }
});

describe("planSteps", () => {
  it("formats BioGenius PLAN.json steps", () => {
    const steps = planSteps({
      plan: [
        { step_number: 1, description: "QC", tools: "FastQC" },
        { step_number: 2, description: "Align", tools: "BWA" },
      ],
    });
    assert.equal(steps.length, 2);
    assert.match(steps[0], /QC/);
    assert.match(steps[1], /BWA/);
  });
});

describe("BioGenius client hardening", () => {
  it("reports gateway unconfigured without token (chat can draft locally)", () => {
    setEnv("BIOGENIUS_GATEWAY_TOKEN", undefined);
    setEnv("BIOGENIUS_GATEWAY_TEST_MODE", undefined);
    assert.equal(biogeniusGatewayConfigured(), false);
    setEnv("BIOGENIUS_GATEWAY_TOKEN", "unit-test-service-token");
    assert.equal(biogeniusGatewayConfigured(), true);
  });

  it("fails closed without BIOGENIUS_GATEWAY_TOKEN (fetch is never called)", async () => {
    setEnv("BIOGENIUS_GATEWAY_TOKEN", undefined);
    setEnv("BIOGENIUS_GATEWAY_TEST_MODE", undefined);
    stubFetch(() => ({ ok: true }));

    await assert.rejects(biogeniusPlan({ goal: "demo goal" }), /BIOGENIUS_GATEWAY_TOKEN/);
    await assert.rejects(biogeniusPlan({ goal: "demo goal", taskId: "attacker-chosen" }), /BIOGENIUS_GATEWAY_TOKEN/);
    await assert.rejects(biogeniusStatus("zs1"), /BIOGENIUS_GATEWAY_TOKEN/);
    await assert.rejects(biogeniusStop("zs1"), /BIOGENIUS_GATEWAY_TOKEN/);
    const health = await biogeniusHealth();
    assert.equal(health.ok, false);
    assert.match(health.detail || "", /BIOGENIUS_GATEWAY_TOKEN/);
    assert.equal(recorded.length, 0);
  });

  it("sends X-BioGenius-Gateway-Token and never sends a client-chosen taskId", async () => {
    setEnv("BIOGENIUS_GATEWAY", "http://127.0.0.1:43128");
    setEnv("BIOGENIUS_GATEWAY_TOKEN", "unit-test-service-token");
    setEnv("BIOGENIUS_GATEWAY_TEST_MODE", undefined);
    stubFetch(() => ({ taskId: "zs-server-generated", plan: { plan: [] }, status: "planned", workflowStage: "confirm" }));

    const out = await biogeniusPlan({
      goal: "demo goal",
      files: ["data.tsv: counts"],
      taskId: "attacker-chosen", // deprecated input — must not reach the wire
      chainSteps: [{ sku: "scrna-seq-v1", label: "QC" }],
    });

    assert.equal(out.taskId, "zs-server-generated");
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].url, `${process.env.BIOGENIUS_GATEWAY}/plan`);
    const headers = recorded[0].init?.headers as Record<string, string>;
    assert.equal(headers[BIOGENIUS_GATEWAY_TOKEN_HEADER], "unit-test-service-token");
    assert.equal(headers["Content-Type"], "application/json");
    const body = JSON.parse(String(recorded[0].init?.body)) as Record<string, unknown>;
    assert.equal("taskId" in body, false, "client-chosen taskId must never be sent");
    assert.equal(body.goal, "demo goal");
    assert.deepEqual(body.files, ["data.tsv: counts"]);
  });

  it("propagates the token header on status and stop calls", async () => {
    setEnv("BIOGENIUS_GATEWAY_TOKEN", "unit-test-service-token");
    setEnv("BIOGENIUS_GATEWAY_TEST_MODE", undefined);
    stubFetch(() => ({
      taskId: "zs1",
      status: "running",
      workflowStage: "execute",
      elapsedSec: 1,
      logTail: "",
      confirmed: true,
    }));

    await biogeniusStatus("zs1");
    assert.equal(recorded.length, 1);
    assert.match(recorded[0].url, /\/jobs\/zs1$/);
    assert.equal(
      (recorded[0].init?.headers as Record<string, string>)[BIOGENIUS_GATEWAY_TOKEN_HEADER],
      "unit-test-service-token",
    );

    await biogeniusStop("biogenius-zs1");
    assert.equal(recorded.length, 2);
    assert.match(recorded[1].url, /\/jobs\/zs1\/stop$/);
    assert.equal(
      (recorded[1].init?.headers as Record<string, string>)[BIOGENIUS_GATEWAY_TOKEN_HEADER],
      "unit-test-service-token",
    );
  });

  it("explicit test mode allows calls without a token (no token header sent)", async () => {
    setEnv("BIOGENIUS_GATEWAY_TOKEN", undefined);
    setEnv("BIOGENIUS_GATEWAY_TEST_MODE", "1");
    stubFetch(() => ({ taskId: "zs-no-token", plan: { plan: [] }, status: "planned" }));

    const out = await biogeniusPlan({ goal: "demo goal" });
    assert.equal(out.taskId, "zs-no-token");
    assert.equal(recorded.length, 1);
    const headers = recorded[0].init?.headers as Record<string, string>;
    assert.equal(BIOGENIUS_GATEWAY_TOKEN_HEADER in headers, false);
  });
});
