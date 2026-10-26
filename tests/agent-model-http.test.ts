import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AgentModelHttpError,
  agentChatMode,
  completeAgentModel,
  postAgentModel,
  type ModelCompletion,
} from "../src/lib/agent/model-http";

const API_KEY = "synthetic-agent-key-do-not-leak";
const PROVIDER_TEXT = "provider-private-response-body";
const MODEL_URL = "https://model.invalid/v1/chat/completions";

test("content-only chat disables thinking only on the official DeepSeek endpoint", () => {
  assert.deepEqual(agentChatMode("https://api.deepseek.com"), { thinking: { type: "disabled" } });
  assert.deepEqual(agentChatMode("https://api.deepseek.com/v1"), { thinking: { type: "disabled" } });
  for (const base of ["https://proxy.invalid", "https://api.deepseek.com.evil.invalid", "http://api.deepseek.com", "https://user:password@api.deepseek.com", "invalid"]) {
    assert.deepEqual(agentChatMode(base), {});
  }
});

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const textCompletion: ModelCompletion = {
  choices: [{ message: { role: "assistant", content: "ready" } }],
  usage: { total_tokens: 17 },
};

test("a final text answer may explicitly have null tool_calls", async () => {
  const result = await postAgentModel(MODEL_URL, API_KEY, {}, undefined, async () => response({
    choices: [{ message: { role: "assistant", content: "finished", tool_calls: null } }],
  }));
  assert.equal(result.choices[0].message.content, "finished");
});

async function runThroughComplete(
  transport: typeof fetch,
  calls: boolean[],
  signal?: AbortSignal,
) {
  return completeAgentModel(true, (withTools) => {
    calls.push(withTools);
    return postAgentModel(
      MODEL_URL,
      API_KEY,
      { model: "synthetic-model", messages: [{ role: "user", content: "hello" }], ...(withTools ? { tools: [] } : {}) },
      signal,
      transport,
    );
  });
}

test("only an explicit unsupported-tools 400 or 422 gets one tools-free fallback", async (t) => {
  const cases = [
    { name: "400 unsupported_tools", status: 400, error: { code: "unsupported_tools", message: PROVIDER_TEXT } },
    { name: "422 unsupported tools parameter", status: 422, error: { code: "unsupported_parameter", param: "tools", message: PROVIDER_TEXT } },
  ];

  for (const item of cases) {
    await t.test(item.name, async () => {
      const calls: boolean[] = [];
      const result = await runThroughComplete(async (_input, init) => {
        assert.equal(init?.method, "POST");
        return calls.length === 1
          ? response({ error: item.error }, item.status)
          : response(textCompletion);
      }, calls);

      assert.deepEqual(calls, [true, false]);
      assert.equal(result.toolsUsable, false);
      assert.equal(result.data.choices[0].message.content, "ready");
    });
  }
});

test("ordinary HTTP failures never resend and never expose provider body or key", async (t) => {
  const cases = [
    { name: "ordinary 400", status: 400, error: { code: "invalid_request_error", message: PROVIDER_TEXT } },
    { name: "authentication 401", status: 401, error: { message: `${PROVIDER_TEXT} ${API_KEY}` } },
    { name: "authorization 403", status: 403, error: { message: PROVIDER_TEXT } },
    { name: "rate limit 429", status: 429, error: { message: PROVIDER_TEXT } },
    { name: "server 500", status: 500, error: { message: PROVIDER_TEXT } },
    { name: "gateway 503", status: 503, error: { message: PROVIDER_TEXT } },
  ];

  for (const item of cases) {
    await t.test(item.name, async () => {
      const calls: boolean[] = [];
      await assert.rejects(
        runThroughComplete(async () => response({ error: item.error }, item.status), calls),
        (error: unknown) => {
          assert.ok(error instanceof AgentModelHttpError);
          assert.equal(error.toolsUnsupported, false);
          assert.doesNotMatch(error.message, new RegExp(PROVIDER_TEXT));
          assert.doesNotMatch(error.message, new RegExp(API_KEY));
          return true;
        },
      );
      assert.deepEqual(calls, [true]);
    });
  }
});

test("timeout, abort and network failures do not retry", async (t) => {
  const cases: { name: string; transport: typeof fetch; signal?: AbortSignal; code: string }[] = [
    { name: "timeout", transport: async () => { throw new DOMException(`${PROVIDER_TEXT} ${API_KEY}`, "TimeoutError"); }, code: "agent_model_transport_unknown" },
    { name: "network failure", transport: async () => { throw new TypeError(`${PROVIDER_TEXT} ${API_KEY}`); }, code: "agent_model_transport_unknown" },
  ];
  const aborted = new AbortController();
  aborted.abort(new Error(`${PROVIDER_TEXT} ${API_KEY}`));
  cases.push({ name: "aborted before send", transport: async () => response(textCompletion), signal: aborted.signal, code: "agent_model_request_aborted" });

  for (const item of cases) {
    await t.test(item.name, async () => {
      const calls: boolean[] = [];
      await assert.rejects(runThroughComplete(item.transport, calls, item.signal), (error: unknown) => {
        assert.ok(error instanceof AgentModelHttpError);
        assert.equal(error.code, item.code);
        assert.doesNotMatch(error.message, new RegExp(PROVIDER_TEXT));
        assert.doesNotMatch(error.message, new RegExp(API_KEY));
        return true;
      });
      assert.deepEqual(calls, [true]);
    });
  }

  await t.test("abort after request starts", async () => {
    const controller = new AbortController();
    const calls: boolean[] = [];
    let transportCalls = 0;
    const transport: typeof fetch = async (_input, init) => {
      transportCalls += 1;
      setImmediate(() => controller.abort(new Error(`${PROVIDER_TEXT} ${API_KEY}`)));
      await new Promise<never>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      });
      throw new Error("unreachable");
    };

    await assert.rejects(runThroughComplete(transport, calls, controller.signal), (error: unknown) => {
      assert.ok(error instanceof AgentModelHttpError);
      assert.equal(error.code, "agent_model_request_aborted");
      assert.doesNotMatch(error.message, new RegExp(PROVIDER_TEXT));
      assert.doesNotMatch(error.message, new RegExp(API_KEY));
      return true;
    });
    assert.deepEqual(calls, [true]);
    assert.equal(transportCalls, 1);
  });
});

test("invalid JSON, choices and tool calls fail closed without retry", async (t) => {
  const cases: { name: string; transport: typeof fetch }[] = [
    { name: "invalid JSON", transport: async () => new Response("{broken", { status: 200 }) },
    { name: "missing choices", transport: async () => response({ id: "x", choices: [] }) },
    { name: "missing message", transport: async () => response({ choices: [{}] }) },
    {
      name: "malformed tool call",
      transport: async () => response({
        choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "call-1", type: "function", function: { name: "lookup", arguments: { unsafe: true } } }] } }],
      }),
    },
  ];

  for (const item of cases) {
    await t.test(item.name, async () => {
      const calls: boolean[] = [];
      await assert.rejects(
        runThroughComplete(item.transport, calls),
        (error: unknown) => {
          assert.ok(error instanceof AgentModelHttpError);
          assert.equal(error.code, "agent_model_response_invalid");
          assert.doesNotMatch(error.message, new RegExp(API_KEY));
          assert.doesNotMatch(error.message, new RegExp(PROVIDER_TEXT));
          return true;
        },
      );
      assert.deepEqual(calls, [true]);
    });
  }
});

test("request preserves model, messages and abort signal and rejects redirects", async () => {
  const controller = new AbortController();
  let capturedUrl: string | URL | Request | undefined;
  let capturedInit: RequestInit | undefined;
  const result = await postAgentModel(
    MODEL_URL,
    API_KEY,
    { model: "synthetic-model", messages: [{ role: "user", content: "keep this message" }], tools: [{ type: "function" }] },
    controller.signal,
    async (input, init) => {
      capturedUrl = input;
      capturedInit = init;
      return response(textCompletion);
    },
  );

  assert.equal(String(capturedUrl), MODEL_URL);
  assert.equal(capturedInit?.method, "POST");
  assert.equal(capturedInit?.redirect, "error");
  assert.equal(capturedInit?.signal, controller.signal);
  assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
    model: "synthetic-model",
    messages: [{ role: "user", content: "keep this message" }],
    tools: [{ type: "function" }],
  });
  assert.equal(new Headers(capturedInit?.headers).get("authorization"), `Bearer ${API_KEY}`);
  assert.equal(result.choices[0].message.content, "ready");
});

test("assistant tool-call response with null content and usage is accepted", async () => {
  const expected: ModelCompletion = {
    choices: [{
      message: {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "call-1", type: "function", function: { name: "lookup", arguments: "{\"id\":1}" } }],
      },
    }],
    usage: { total_tokens: 23 },
  };

  const actual = await postAgentModel(MODEL_URL, API_KEY, { model: "synthetic-model", messages: [] }, undefined, async () => response(expected));
  assert.deepEqual(actual, expected);
});
