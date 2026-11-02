import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { executeApprovedPlan, getApprovedRunStatus, isRpcPreExecutionFailureCode } from "../services/biomni-worker/adapter";
import { computeRpcRequestDigest, terminalRemoteOutcome } from "../services/biomni-worker/worker";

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

// This authority is a test transport fixture, not a production grant issuer.
// It makes uncertain-I/O assertions reach the authenticated v2 transport path.
const authorizedTransport = {
  prepareA1Dispatch: async (requestDigest: string) => ({
    ticket: "test-only-ticket", dispatchId: "test-only-dispatch", requestDigest,
    approvedContentDigest: "b".repeat(64), expiresAt: Date.now() + 30_000,
    holder: { executionId: "test-execution", instance: "test-instance", startNonce: "test-nonce", epoch: 1 },
  }),
  waitA1Completion: async (): Promise<never> => { throw new Error("unexpected_monitor_for_failed_transport"); },
};

describe("A1 adapter uncertain HTTP outcomes", () => {
  it("does not turn a storage-error status into a recoverable terminal outcome", () => {
    const startedAt = new Date(Date.now() - 1000);
    const remote = {
      runId: input.runId, revision: input.revision, requestDigest: "c".repeat(64),
      status: "failed" as const, errorCode: "execution_storage_unavailable",
      endedAt: new Date().toISOString(), cleanupVerified: true,
    };
    for (const options of [{}, { reviewedSandbox: true }, { scientificData: true }]) {
      assert.equal(terminalRemoteOutcome(remote, startedAt, options), null);
    }
  });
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
      await assert.rejects(executeApprovedPlan({ ...input, ...authorizedTransport, signal: controller.signal }), /a1_execution_outcome_unknown/);
      assert.equal(cancelDigest, computeRpcRequestDigest({ runId: input.runId, inputHash: input.inputHash, revision: input.revision, budget: input.budget, plan: input.plan }));
    } finally {
      globalThis.fetch = oldFetch;
      if (oldUrl === undefined) delete process.env.BIOGENIUS_A1_WORKER_URL; else process.env.BIOGENIUS_A1_WORKER_URL = oldUrl;
      if (oldToken === undefined) delete process.env.BIOGENIUS_A1_WORKER_TOKEN; else process.env.BIOGENIUS_A1_WORKER_TOKEN = oldToken;
    }
  });
  it("reads a reviewed-v1 cancellation tombstone and rejects it as authorized-v2 evidence", async () => {
    const previousUrl = process.env.BIOGENIUS_A1_WORKER_URL;
    const previousToken = process.env.BIOGENIUS_A1_WORKER_TOKEN;
    const previousFetch = globalThis.fetch;
    process.env.BIOGENIUS_A1_WORKER_URL = "http://127.0.0.1:4981";
    process.env.BIOGENIUS_A1_WORKER_TOKEN = "test-token";
    const requestedPaths: string[] = [];
    globalThis.fetch = (async (url) => {
      requestedPaths.push(new URL(String(url)).pathname);
      return new Response(JSON.stringify({
      runId: input.runId,
      revision: input.revision,
      requestDigest: "c".repeat(64),
      status: "cancellation_retention_expired",
      errorCode: "cancellation_retention_expired",
      endedAt: "2026-10-29T08:00:00.000000Z",
    }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    try {
      const status = await getApprovedRunStatus({ runId: input.runId, revision: input.revision, protocol: "reviewed-v1" });
      assert.equal(status?.status, "cancellation_retention_expired");
      assert.equal(status?.errorCode, "cancellation_retention_expired");
      assert.equal(status?.endedAt, "2026-10-29T08:00:00.000000Z");
      assert.equal(await getApprovedRunStatus({ runId: input.runId, revision: input.revision }), null);
      assert.deepEqual(requestedPaths, [
        `/v1/approved-runs/${input.runId}`,
        `/v2/authorized-runs/${input.runId}`,
      ]);
    } finally {
      globalThis.fetch = previousFetch;
      if (previousUrl === undefined) delete process.env.BIOGENIUS_A1_WORKER_URL;
      else process.env.BIOGENIUS_A1_WORKER_URL = previousUrl;
      if (previousToken === undefined) delete process.env.BIOGENIUS_A1_WORKER_TOKEN;
      else process.env.BIOGENIUS_A1_WORKER_TOKEN = previousToken;
    }
  });
  it("still rejects a status outside the contract", async () => {
    const previousUrl = process.env.BIOGENIUS_A1_WORKER_URL;
    const previousToken = process.env.BIOGENIUS_A1_WORKER_TOKEN;
    const previousFetch = globalThis.fetch;
    process.env.BIOGENIUS_A1_WORKER_URL = "http://127.0.0.1:4981";
    process.env.BIOGENIUS_A1_WORKER_TOKEN = "test-token";
    globalThis.fetch = (async () => new Response(JSON.stringify({
      runId: input.runId,
      revision: input.revision,
      requestDigest: "c".repeat(64),
      status: "cancelled_then_expired_typo",
    }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
    try {
      assert.equal(await getApprovedRunStatus({ runId: input.runId, revision: input.revision, protocol: "reviewed-v1" }), null);
    } finally {
      globalThis.fetch = previousFetch;
      if (previousUrl === undefined) delete process.env.BIOGENIUS_A1_WORKER_URL;
      else process.env.BIOGENIUS_A1_WORKER_URL = previousUrl;
      if (previousToken === undefined) delete process.env.BIOGENIUS_A1_WORKER_TOKEN;
      else process.env.BIOGENIUS_A1_WORKER_TOKEN = previousToken;
    }
  });
  it("keeps a claim storage fault unknown rather than inferring no prior execution", async () => {
    const previousUrl = process.env.BIOGENIUS_A1_WORKER_URL;
    const previousToken = process.env.BIOGENIUS_A1_WORKER_TOKEN;
    const previousFetch = globalThis.fetch;
    let fetchCalls = 0;
    let eventCalls = 0;
    process.env.BIOGENIUS_A1_WORKER_URL = "http://127.0.0.1:4981";
    process.env.BIOGENIUS_A1_WORKER_TOKEN = "test-token";
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ error: "execution_storage_unavailable" }), { status: 503, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    try {
      assert.equal(isRpcPreExecutionFailureCode("execution_storage_unavailable"), false);
      await assert.rejects(
        executeApprovedPlan({ ...input, ...authorizedTransport, onEvent: async () => { eventCalls += 1; } }),
        { message: "a1_execution_outcome_unknown" },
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
  for (const scenario of ["lost-response-then-duplicate", "concurrent-ambiguous-commit"] as const) {
    it(`preserves uncertainty for ${scenario} without automatic retries`, async () => {
      const previousUrl = process.env.BIOGENIUS_A1_WORKER_URL;
      const previousToken = process.env.BIOGENIUS_A1_WORKER_TOKEN;
      const previousFetch = globalThis.fetch;
      let fetchCalls = 0, eventCalls = 0, monitorCalls = 0;
      const requests: Array<{ path: string; method: string | undefined }> = [];
      process.env.BIOGENIUS_A1_WORKER_URL = "http://127.0.0.1:4981";
      process.env.BIOGENIUS_A1_WORKER_TOKEN = "test-token";
      globalThis.fetch = (async (url, init) => {
        fetchCalls += 1;
        requests.push({ path: new URL(String(url)).pathname, method: init?.method });
        // Transport simulation only: the first response may be lost after a
        // remote start; the later storage error cannot establish its absence.
        if (scenario === "lost-response-then-duplicate" && fetchCalls === 1) throw new Error("response_lost");
        return new Response(JSON.stringify({ error: "execution_storage_unavailable" }), { status: 503 });
      }) as typeof fetch;
      const invoke = () => assert.rejects(executeApprovedPlan({
        ...input, ...authorizedTransport,
        onEvent: async () => { eventCalls += 1; },
        waitA1Completion: async (): Promise<never> => { monitorCalls += 1; throw new Error("unexpected_monitor"); },
      }), { message: "a1_execution_outcome_unknown" });
      try {
        if (scenario === "lost-response-then-duplicate") { await invoke(); await invoke(); }
        else await Promise.all([invoke(), invoke()]);
        assert.equal(fetchCalls, 2, "exactly one HTTP attempt per explicit invocation");
        assert.deepEqual(requests, [
          { path: "/v2/authorized-runs/execute", method: "POST" },
          { path: "/v2/authorized-runs/execute", method: "POST" },
        ]);
        assert.equal(eventCalls, 0);
        assert.equal(monitorCalls, 0);
        assert.equal(isRpcPreExecutionFailureCode("execution_storage_unavailable"), false);
      } finally {
        globalThis.fetch = previousFetch;
        if (previousUrl === undefined) delete process.env.BIOGENIUS_A1_WORKER_URL;
        else process.env.BIOGENIUS_A1_WORKER_URL = previousUrl;
        if (previousToken === undefined) delete process.env.BIOGENIUS_A1_WORKER_TOKEN;
        else process.env.BIOGENIUS_A1_WORKER_TOKEN = previousToken;
      }
    });
  }
  it("still treats a cancellation storage fault as an unknown outcome", async () => {
    const previousUrl = process.env.BIOGENIUS_A1_WORKER_URL;
    const previousToken = process.env.BIOGENIUS_A1_WORKER_TOKEN;
    const previousFetch = globalThis.fetch;
    let eventCalls = 0;
    process.env.BIOGENIUS_A1_WORKER_URL = "http://127.0.0.1:4981";
    process.env.BIOGENIUS_A1_WORKER_TOKEN = "test-token";
    globalThis.fetch = (async () => new Response(
      JSON.stringify({ error: "cancellation_storage_unavailable" }),
      { status: 503, headers: { "content-type": "application/json" } },
    )) as typeof fetch;
    try {
      // The cancellation may have arrived after the child existed, so this code
      // must never be treated as proof that nothing was launched.
      assert.equal(isRpcPreExecutionFailureCode("cancellation_storage_unavailable"), false);
      await assert.rejects(
        executeApprovedPlan({ ...input, ...authorizedTransport, onEvent: async () => { eventCalls += 1; } }),
        { message: "a1_execution_outcome_unknown" },
      );
      assert.equal(eventCalls, 0);
    } finally {
      globalThis.fetch = previousFetch;
      if (previousUrl === undefined) delete process.env.BIOGENIUS_A1_WORKER_URL;
      else process.env.BIOGENIUS_A1_WORKER_URL = previousUrl;
      if (previousToken === undefined) delete process.env.BIOGENIUS_A1_WORKER_TOKEN;
      else process.env.BIOGENIUS_A1_WORKER_TOKEN = previousToken;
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
          executeApprovedPlan({ ...input, ...authorizedTransport, onEvent: async () => { eventCalls += 1; } }),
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
