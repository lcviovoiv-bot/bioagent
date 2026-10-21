import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { executeApprovedPlan } from "../services/biomni-worker/adapter";

const input = {
  runId: "adapter-outcome-test",
  inputHash: "a".repeat(64),
  revision: 1,
  budget: { cpuSeconds: 30, memoryMb: 1024, maxToolCalls: 1 },
  plan: {},
  userId: "adapter-test-user",
  projectId: "adapter-test-project",
  signal: new AbortController().signal,
  onEvent: async () => undefined,
};

describe("A1 adapter uncertain HTTP outcomes", () => {
  for (const status of [502, 504]) {
    it(`treats HTTP ${status} with a non-JSON body as unknown, not success`, async () => {
      const previousUrl = process.env.BIOGENIUS_A1_WORKER_URL;
      const previousToken = process.env.BIOGENIUS_A1_WORKER_TOKEN;
      const previousFetch = globalThis.fetch;
      let fetchCalls = 0;
      let eventCalls = 0;
      process.env.BIOGENIUS_A1_WORKER_URL = "http://127.0.0.1:4981";
      process.env.BIOGENIUS_A1_WORKER_TOKEN = "test-token";
      globalThis.fetch = (async () => {
        fetchCalls += 1;
        return new Response("upstream gateway failed", { status, headers: { "content-type": "text/plain" } });
      }) as typeof fetch;

      try {
        await assert.rejects(
          executeApprovedPlan({ ...input, onEvent: async () => { eventCalls += 1; } }),
          /a1_execution_outcome_unknown/,
        );
        assert.equal(fetchCalls, 1);
        assert.equal(eventCalls, 0);
      } finally {
        globalThis.fetch = previousFetch;
        if (previousUrl === undefined) delete process.env.BIOGENIUS_A1_WORKER_URL;
        else process.env.BIOGENIUS_A1_WORKER_URL = previousUrl;
        if (previousToken === undefined) delete process.env.BIOGENIUS_A1_WORKER_TOKEN;
        else process.env.BIOGENIUS_A1_WORKER_TOKEN = previousToken;
      }
    });
  }
});
