import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { executeApprovedPlan } from "../services/biomni-worker/adapter";
import { computeRpcRequestDigest } from "../services/biomni-worker/worker";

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
  it("matches the Python canonical digest with scientific wire extras", () => {
    const digest = computeRpcRequestDigest({ runId: "run", revision: 1, inputHash: "a".repeat(64), budget: { cpuSeconds: 30, memoryMb: 1024, maxToolCalls: 1 }, plan: { planId: "plan", pipelineId: "test" }, wireExtras: { stagedInputs: { schema: 1, name: "样本" }, inputReceipts: [{ fileId: "f", receiptId: "r", identityDigest: "b".repeat(64) }] } });
    assert.equal(digest, "4604dc29c0832037d2f7dc9bcba2f51ab9e9a4ebee51c5fb7e67d98cfed7f989");
  });
  it("sends the canonical execution digest with cancellation", async () => {
    const oldUrl = process.env.BIOGENIUS_A1_WORKER_URL, oldToken = process.env.BIOGENIUS_A1_WORKER_TOKEN, oldFetch = globalThis.fetch;
    const controller = new AbortController();
    let cancelDigest: string | null = null;
    process.env.BIOGENIUS_A1_WORKER_URL = "http://127.0.0.1:4981";
    process.env.BIOGENIUS_A1_WORKER_TOKEN = "test-token";
    globalThis.fetch = (async (_url, init) => {
      if (init?.method === "DELETE") { cancelDigest = new Headers(init.headers).get("x-biogenius-request-digest"); return new Response(null, { status: 200 }); }
      controller.abort();
      throw new Error("aborted");
    }) as typeof fetch;
    try {
      await assert.rejects(executeApprovedPlan({ ...input, signal: controller.signal }), /a1_execution_outcome_unknown/);
      assert.equal(cancelDigest, computeRpcRequestDigest({ runId: input.runId, inputHash: input.inputHash, revision: input.revision, budget: input.budget, plan: input.plan }));
    } finally {
      globalThis.fetch = oldFetch;
      if (oldUrl === undefined) delete process.env.BIOGENIUS_A1_WORKER_URL; else process.env.BIOGENIUS_A1_WORKER_URL = oldUrl;
      if (oldToken === undefined) delete process.env.BIOGENIUS_A1_WORKER_TOKEN; else process.env.BIOGENIUS_A1_WORKER_TOKEN = oldToken;
    }
  });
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
