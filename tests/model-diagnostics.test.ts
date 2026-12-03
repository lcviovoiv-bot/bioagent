import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LlmConfigError, LlmRequestError } from "../src/lib/agent/llm-client";
import { AgentModelHttpError } from "../src/lib/agent/model-http";
import {
  classifyModelFailure,
  MODEL_FAILURE_REASONS,
  modelFailureHint,
  modelFailureLog,
} from "../src/lib/agent/model-diagnostics";

/**
 * 「科研模型暂时不可用」/`review_model_failed` used to be the only observable fact
 * about a model failure, because the catch blocks threw the error away. These
 * cases pin the mapping from an error to a cause the operator can act on.
 */
describe("model failure classification", () => {
  it("separates the four provider refusals that used to look identical", () => {
    const rejected = (status: number) => classifyModelFailure(new LlmRequestError("provider_rejected", status));
    assert.deepEqual(rejected(401), { reason: "auth", status: 401 });
    assert.deepEqual(rejected(403), { reason: "auth", status: 403 });
    assert.deepEqual(rejected(404), { reason: "model_not_found", status: 404 });
    assert.deepEqual(rejected(429), { reason: "rate_limited", status: 429 });
    assert.deepEqual(rejected(503), { reason: "provider_unavailable", status: 503 });
    assert.deepEqual(rejected(400), { reason: "rejected", status: 400 });
  });

  it("keeps the config sub-code so the missing variable can be named", () => {
    assert.deepEqual(classifyModelFailure(new LlmConfigError("missing_api_key")), {
      reason: "config",
      configCode: "missing_api_key",
    });
    assert.deepEqual(classifyModelFailure(new LlmConfigError("invalid_endpoint")), {
      reason: "config",
      configCode: "invalid_endpoint",
    });
  });

  it("maps transport-level outcomes", () => {
    assert.equal(classifyModelFailure(new LlmRequestError("request_timeout")).reason, "timeout");
    assert.equal(classifyModelFailure(new LlmRequestError("request_aborted")).reason, "aborted");
    assert.equal(classifyModelFailure(new LlmRequestError("request_failed")).reason, "network");
    assert.equal(classifyModelFailure(new LlmRequestError("invalid_response")).reason, "invalid_response");
    assert.equal(classifyModelFailure(new LlmRequestError("stream_truncated")).reason, "invalid_response");
  });

  it("maps the agent transport errors", () => {
    assert.equal(classifyModelFailure(new AgentModelHttpError("agent_model_request_aborted")).reason, "aborted");
    assert.equal(classifyModelFailure(new AgentModelHttpError("agent_model_response_invalid")).reason, "invalid_response");
    assert.equal(classifyModelFailure(new AgentModelHttpError("agent_model_request_rejected")).reason, "rejected");
  });

  it("recognises a socket failure and refuses to guess otherwise", () => {
    const refused = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
    assert.equal(classifyModelFailure(refused).reason, "network");
    assert.equal(classifyModelFailure(new Error("boom")).reason, "unknown");
    assert.equal(classifyModelFailure(undefined).reason, "unknown");
    assert.equal(classifyModelFailure("string").reason, "unknown");
  });

  it("only ever returns a listed reason", () => {
    const samples: unknown[] = [
      new LlmRequestError("provider_rejected", 402),
      new LlmConfigError("unsupported_source"),
      new AgentModelHttpError("agent_model_transport_unknown"),
      new Error("x"),
      null,
    ];
    for (const sample of samples) {
      assert.ok((MODEL_FAILURE_REASONS as readonly string[]).includes(classifyModelFailure(sample).reason));
    }
  });

  it("never tells the operator to retry something retrying cannot fix", () => {
    for (const reason of ["config", "auth", "model_not_found"] as const) {
      const hint = modelFailureHint({ reason });
      assert.ok(!/稍后重试/.test(hint), `${reason} must not suggest a plain retry: ${hint}`);
      assert.ok(hint.length > 0);
    }
    assert.match(modelFailureHint({ reason: "rate_limited" }), /稍后重试/);
  });

  it("logs a leak-free record", () => {
    const record = modelFailureLog(new LlmRequestError("provider_rejected", 401), { model: "deepseek-chat" });
    assert.equal(record.reason, "auth");
    assert.equal(record.status, 401);
    assert.equal(record.model, "deepseek-chat");
    const serialized = JSON.stringify(record);
    assert.ok(!/sk-|Bearer|api\.deepseek\.com/.test(serialized), "must not carry keys or endpoints");
  });
});
