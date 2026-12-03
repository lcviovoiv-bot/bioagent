/**
 * End-to-end harness for the strict A1 worker HTTP seam.
 *
 * A real `node:http` server (tests/helpers/a1-fake-worker.ts) plays the worker,
 * so `createA1WorkerExecutor` runs its production fetch path: bearer token,
 * session id, language classification, status/error mapping, timeouts, aborts
 * and the per-turn session DELETE. No Python worker and no provider is used.
 */
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createA1WorkerExecutor, type A1WorkerExecutorConfig } from "../src/lib/agent/biomni/a1-worker-executor";
import { startFakeWorker, type FakeWorker, type FakeWorkerReply, type FakeWorkerRequest } from "./helpers/a1-fake-worker";

const TOKEN = "a1-worker-http-test-token-0123456789";
const SESSION = "conv_http_e2e";
const servers: FakeWorker[] = [];

async function worker(
  handler: (request: FakeWorkerRequest) => FakeWorkerReply | Promise<FakeWorkerReply>,
): Promise<FakeWorker> {
  const server = await startFakeWorker(handler);
  servers.push(server);
  return server;
}

function executorFor(server: FakeWorker, overrides: Partial<A1WorkerExecutorConfig> = {}) {
  return createA1WorkerExecutor({
    baseUrl: server.baseUrl,
    token: TOKEN,
    sessionId: SESSION,
    ...overrides,
  });
}

function completed(text: string): FakeWorkerReply {
  return { status: 200, body: JSON.stringify({ status: "completed", text }) };
}

after(async () => {
  await Promise.all(servers.map((server) => server.close()));
});

describe("createA1WorkerExecutor over real HTTP", () => {
  it("authenticates with a bearer token and classifies python/R/bash/CLI", async () => {
    const server = await worker((request) => {
      const language = typeof request.json?.language === "string" ? request.json.language : "?";
      return completed(`ran ${language}`);
    });
    // A trailing slash must not produce a double slash in the endpoint.
    const executor = executorFor(server, { baseUrl: `${server.baseUrl}/` });

    // `#!CLI` is not a fourth interpreter. Upstream biomni (agent/a1.py) folds a
    // CLI body into one bash command before the worker sees it, so the worker
    // language is bash while the client still reports the author's runtime.
    const cases = [
      { code: "print(1)", runtime: "python", workerLanguage: "python", body: "print(1)" },
      { code: "#!R\nprint(2)", runtime: "r", workerLanguage: "r", body: "print(2)" },
      { code: "#!BASH\necho hi", runtime: "bash", workerLanguage: "bash", body: "echo hi" },
      { code: "#!CLI\necho\n  hi", runtime: "cli", workerLanguage: "bash", body: "echo hi" },
    ] as const;

    for (const item of cases) {
      const outcome = await executor.execute(item.code);
      assert.equal(outcome.ok, true, `${item.runtime} should succeed`);
      assert.equal(outcome.runtime, item.runtime);
      assert.equal(outcome.stdout, `ran ${item.workerLanguage}`);
      assert.equal(outcome.exitCode, 0);
      assert.equal(outcome.timedOut, false);
    }

    assert.equal(server.requests.length, cases.length);
    for (const [index, request] of server.requests.entries()) {
      assert.equal(request.method, "POST");
      assert.equal(request.path, "/v1/chat/a1/exec");
      assert.equal(request.authorization, `Bearer ${TOKEN}`);
      assert.match(request.contentType, /application\/json/);
      assert.equal(request.json?.sessionId, SESSION);
      assert.equal(request.json?.language, cases[index].workerLanguage);
      assert.equal(request.json?.code, cases[index].body);
      // 默认预算跟随上游 BiomniConfig.timeout_seconds（600s），不再是本地另立的 900s。
      assert.equal(request.json?.timeoutSeconds, 600, "default worker budget is forwarded");
    }
  });

  it("maps 4xx refusals to their stable worker codes", async () => {
    const server = await worker((request) => {
      const code = typeof request.json?.code === "string" ? request.json.code : "";
      if (code.includes("unauthenticated")) {
        return { status: 401, body: JSON.stringify({ code: "chat_exec_unauthenticated" }) };
      }
      if (code.includes("invalid")) {
        return { status: 422, body: JSON.stringify({ code: "chat_code_invalid" }) };
      }
      return { status: 400, body: "<html>bad request</html>" };
    });
    const executor = executorFor(server);

    const unauthorized = await executor.execute("print('unauthenticated')");
    assert.equal(unauthorized.ok, false);
    assert.equal(unauthorized.errorCode, "chat_exec_unauthenticated");
    assert.equal(unauthorized.stderr, "chat_exec_unauthenticated");
    assert.equal(unauthorized.exitCode, null);
    assert.equal(unauthorized.timedOut, false);

    const invalidCode = await executor.execute("print('invalid code')");
    assert.equal(invalidCode.errorCode, "chat_code_invalid");

    const nonJson = await executor.execute("print('plain')");
    assert.equal(nonJson.errorCode, "chat_execution_failed", "a non-JSON error body falls back to the generic code");

    const timedOut = await worker(() => ({ status: 408, body: JSON.stringify({ code: "chat_exec_timeout" }) }));
    const timeoutOutcome = await executorFor(timedOut).execute("print('slow')");
    assert.equal(timeoutOutcome.errorCode, "chat_exec_timeout");
    assert.equal(timeoutOutcome.timedOut, true, "HTTP 408 is reported as timed out, not as a generic failure");
  });

  it("maps 5xx failures and refuses to follow a redirect", async () => {
    const server = await worker((request) => {
      const code = typeof request.json?.code === "string" ? request.json.code : "";
      if (code.includes("busy")) return { status: 503, body: JSON.stringify({ code: "chat_worker_busy" }) };
      return { status: 500, body: "<html>internal error</html>" };
    });
    const executor = executorFor(server);

    const busy = await executor.execute("print('busy')");
    assert.equal(busy.ok, false);
    assert.equal(busy.errorCode, "chat_worker_busy");
    assert.equal(busy.timedOut, false);

    const crashed = await executor.execute("print('crash')");
    assert.equal(crashed.ok, false);
    assert.equal(crashed.errorCode, "chat_execution_failed");
    assert.equal(crashed.stderr, "chat_execution_failed");

    const redirecting = await worker(() => ({
      status: 302,
      headers: { location: "http://127.0.0.1:1/elsewhere" },
      body: "",
    }));
    const redirected = await executorFor(redirecting).execute("print('redirect')");
    assert.equal(redirected.ok, false);
    assert.equal(redirected.errorCode, "worker_unreachable", "redirect: 'error' refuses to follow a 302");
  });

  it("reports an invalid 200 payload instead of inventing a success", async () => {
    const server = await worker((request) => {
      const code = typeof request.json?.code === "string" ? request.json.code : "";
      if (code.includes("failed")) return { status: 200, body: JSON.stringify({ status: "failed", text: "boom" }) };
      if (code.includes("missing")) return { status: 200, body: JSON.stringify({ status: "completed" }) };
      return { status: 200, body: JSON.stringify({ status: "completed", text: 42 }) };
    });
    const executor = executorFor(server);
    for (const code of ["print('failed')", "print('missing text')", "print('non-string')"]) {
      const outcome = await executor.execute(code);
      assert.equal(outcome.ok, false, code);
      assert.equal(outcome.errorCode, "chat_execution_result_invalid", code);
      assert.equal(outcome.exitCode, null, code);
    }
  });

  it("times out a hanging worker with request_timeout", async () => {
    const server = await worker((request) =>
      request.method === "DELETE" ? { status: 200, body: "{}" } : { hang: true });
    const executor = executorFor(server, { timeoutMs: 150 });
    const startedAt = Date.now();
    const outcome = await executor.execute("print('never answers')");
    const elapsed = Date.now() - startedAt;

    assert.equal(outcome.ok, false);
    assert.equal(outcome.errorCode, "request_timeout");
    assert.equal(outcome.timedOut, true);
    assert.ok(elapsed < 5_000, `timed out in ${elapsed}ms`);
    // The turn-end session DELETE is a second request by design; only the
    // execution POST carries the clamped budget.
    const execRequests = server.requests.filter((request) => request.method === "POST");
    assert.equal(execRequests.length, 1);
    assert.equal(execRequests[0].json?.timeoutSeconds, 1, "sub-second budgets are clamped to 1s for the worker");
  });

  it("maps a caller abort to request_aborted and does not claim a timeout", async () => {
    const server = await worker((request) =>
      request.method === "DELETE" ? { status: 200, body: "{}" } : { hang: true });
    const executor = executorFor(server, { timeoutMs: 30_000 });
    const controller = new AbortController();
    const pending = executor.execute("print('aborted')", controller.signal);
    setTimeout(() => controller.abort(), 50);
    const outcome = await pending;

    assert.equal(outcome.ok, false);
    assert.equal(outcome.errorCode, "request_aborted");
    assert.equal(outcome.timedOut, false);
  });

  it("deletes the worker session with the bearer token when the turn ends", async () => {
    const server = await worker((request) =>
      request.method === "DELETE"
        ? { status: 200, body: "{}" }
        : completed("ok\n"));
    const executor = executorFor(server);
    await executor.close?.();

    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0].method, "DELETE");
    assert.equal(server.requests[0].path, `/v1/chat/a1/session/${SESSION}`);
    assert.equal(server.requests[0].authorization, `Bearer ${TOKEN}`);
  });

  it("swallows a failing session DELETE so the turn cannot be held open", async () => {
    const server = await worker(() => ({ status: 500, body: "{}" }));
    const executor = executorFor(server);
    await executor.close?.();
    assert.equal(server.requests.length, 1);
  });

  it("refuses an unsafe configuration or endpoint without any request", async () => {
    assert.throws(() => createA1WorkerExecutor({ baseUrl: "http://127.0.0.1:1", token: "short", sessionId: SESSION }),
      /a1_worker_token_invalid/);
    assert.throws(() => createA1WorkerExecutor({ baseUrl: "http://127.0.0.1:1", token: TOKEN, sessionId: "../escape" }),
      /a1_session_id_invalid/);

    const server = await worker(() => completed("must not run"));
    // endpoint() refuses a base URL without a scheme before any socket opens;
    // the executor reports that refusal through its unreachable path.
    const noScheme = await executorFor(server, { baseUrl: "127.0.0.1:18792" }).execute("print(1)");
    assert.equal(noScheme.ok, false);
    assert.equal(noScheme.errorCode, "worker_unreachable");
    assert.equal(server.requests.length, 0, "an invalid endpoint never reaches the network");

    const empty = await executorFor(server).execute("#!R\n   ");
    assert.equal(empty.ok, false);
    assert.equal(empty.errorCode, "a1_execute_body_empty");
    assert.equal(server.requests.length, 0, "an empty body is refused before dispatch");
  });
});
