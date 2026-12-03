/**
 * `disable_fallbacks` must also cover the engine's *second* silent fallback:
 * a provider that rejects tool calling used to continue as plain chat, so the
 * turn "succeeded" without executing any tool.
 *
 * Three layers are pinned here:
 *  - the native tool loop (`callZhishengWithTools` -> `completeAgentModel`);
 *  - the production dialogue (`runScientificDialogue` -> `chatCompletion`);
 *  - the whole `runZhisheng` turn (throw is not softened into a reply) and the
 *    public task policy handoff to the engine input.
 *
 * The flag-off cases assert the historical behaviour is untouched.
 */
import "./support/owned-db-env";
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { FALLBACK_DISABLED, FallbackDisabledError } from "../src/lib/agent/fail-closed";
import { LlmRequestError, type LlmConfig } from "../src/lib/agent/llm-client";
import { executePublicTaskTurn, type PublicTaskTurnDb } from "../src/lib/api-keys/task-turn";

const USER = "u-failclosed";

before(async () => {
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: { id: USER, nickname: USER, orgName: "failclosed", phone: "13900009811", wallet: { create: { availableFen: 10_000, frozenFen: 0 } } },
  });
  await prisma.$disconnect();
});

const API_KEY = "synthetic-failclosed-key";
const TOOLS_REJECTED = { error: { code: "unsupported_tools", message: "tools are not supported by this model" } };

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

type Body = {
  tools?: unknown[];
  messages: Array<{ role: string; content?: string | null; tool_calls?: unknown[] }>;
};

test("fail-closed: a tools rejection fails instead of answering without tools", async () => {
  const realFetch = globalThis.fetch;
  const bodies: Body[] = [];
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as Body);
    return jsonResponse(400, TOOLS_REJECTED);
  }) as typeof globalThis.fetch;
  try {
    const { callZhishengWithTools } = await import("../src/lib/agent/engine");
    await assert.rejects(
      () => callZhishengWithTools("分析这批数据", API_KEY, [], { projectId: "p-failclosed", disableFallbacks: true }),
      (error: unknown) => {
        assert.ok(error instanceof FallbackDisabledError);
        assert.equal(error.message, FALLBACK_DISABLED);
        return true;
      },
    );
    // The tools-free retry must not be sent at all.
    assert.equal(bodies.length, 1);
    assert.ok(Array.isArray(bodies[0].tools));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("default behaviour: the same rejection still gets its one tools-free retry", async () => {
  const realFetch = globalThis.fetch;
  const bodies: Body[] = [];
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as Body);
    if (bodies.length === 1) return jsonResponse(400, TOOLS_REJECTED);
    return jsonResponse(200, { choices: [{ message: { role: "assistant", content: "不带工具的回答" } }], usage: { total_tokens: 7 } });
  }) as typeof globalThis.fetch;
  try {
    const { callZhishengWithTools } = await import("../src/lib/agent/engine");
    const reply = await callZhishengWithTools("分析这批数据", API_KEY, [], { projectId: "p-default" });
    assert.equal(reply, "不带工具的回答");
    assert.equal(bodies.length, 2);
    assert.equal(bodies[1].tools, undefined, "the retry is genuinely tools-free");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("fail-closed: a supported tool round-trip still completes normally", async () => {
  const realFetch = globalThis.fetch;
  const bodies: Body[] = [];
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as Body);
    if (bodies.length === 1) {
      return jsonResponse(200, {
        choices: [{
          message: {
            role: "assistant",
            content: "",
            tool_calls: [{
              id: "call_1",
              type: "function",
              function: { name: "list_official_biomni_tools", arguments: JSON.stringify({ query: "RNA" }) },
            }],
          },
        }],
        usage: { total_tokens: 11 },
      });
    }
    return jsonResponse(200, { choices: [{ message: { role: "assistant", content: "工具结果已读取" } }], usage: { total_tokens: 5 } });
  }) as typeof globalThis.fetch;
  try {
    const { callZhishengWithTools } = await import("../src/lib/agent/engine");
    const reply = await callZhishengWithTools("有哪些 RNA 工具", API_KEY, [], { projectId: "p-tools", disableFallbacks: true });
    assert.equal(reply, "工具结果已读取");
    assert.equal(bodies.length, 2);
    const toolMessage = bodies[1].messages.find((message) => message.role === "tool");
    assert.ok(toolMessage, "the tool observation is fed back to the model");
    assert.ok(String(toolMessage?.content).length > 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

const DIALOGUE_CONFIG: LlmConfig = {
  provider: "openai-compatible",
  model: "synthetic-tools-rejecting-model",
  source: "Custom",
  temperature: 0,
  baseUrl: "https://model.invalid/v1/chat/completions",
  apiKey: API_KEY,
  timeoutMs: 5_000,
  anthropicVersion: "2023-06-01",
};

test("fail-closed: the production dialogue refuses a provider that cannot call tools", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => jsonResponse(400, TOOLS_REJECTED)) as typeof globalThis.fetch;
  try {
    const { runScientificDialogue } = await import("../src/lib/agent/scientific-dialogue");
    await assert.rejects(
      () =>
        runScientificDialogue({
          query: "分析这批数据",
          history: [],
          context: {},
          config: DIALOGUE_CONFIG,
          runTool: async () => "unused",
          disableFallbacks: true,
        }),
      FallbackDisabledError,
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("default behaviour: the dialogue leaves the rejection to the existing handler", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => jsonResponse(400, TOOLS_REJECTED)) as typeof globalThis.fetch;
  try {
    const { runScientificDialogue } = await import("../src/lib/agent/scientific-dialogue");
    await assert.rejects(
      () =>
        runScientificDialogue({
          query: "分析这批数据",
          history: [],
          context: {},
          config: DIALOGUE_CONFIG,
          runTool: async () => "unused",
        }),
      (error: unknown) => {
        assert.ok(error instanceof LlmRequestError);
        assert.equal(error.toolsUnsupported, true);
        // The flag is off: the refusal is not converted at this layer, which is
        // exactly the pre-change behaviour (the engine's catch softens it).
        assert.ok(!(error instanceof FallbackDisabledError));
        return true;
      },
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a follow-up turn hands the context-carried policy to the runner", async () => {
  const db = {
    conversation: {
      findFirst: async () => ({ id: "conv-followup", context: '{"apiPolicy":{"disableFallbacks":true}}' }),
      update: async () => ({ id: "conv-followup" }),
    },
    message: { findFirst: async () => null },
  } as unknown as PublicTaskTurnDb;

  const envBackup = {
    tier: process.env.BIOAGENT_MODEL_STANDARD,
    models: process.env.BIOMNI_LLM_MODEL,
    source: process.env.BIOMNI_SOURCE,
    key: process.env.BIOMNI_CUSTOM_API_KEY,
  };
  process.env.BIOAGENT_MODEL_STANDARD = "synthetic-standard";
  process.env.BIOMNI_LLM_MODEL = "synthetic-standard";
  process.env.BIOMNI_SOURCE = "openai";
  process.env.BIOMNI_CUSTOM_API_KEY = "k";
  try {
    let carried: boolean | undefined;
    await executePublicTaskTurn(
      { conversationId: "conv-followup", userId: "u-followup", userMessageId: "m-1", prompt: "继续" },
      {
        db,
        run: async (turn) => {
          carried = turn.policy?.disableFallbacks;
          return { assistantMessageId: null };
        },
      },
    );
    assert.equal(carried, true, "follow-ups omit `policy`; the resolved one must still reach the runner");
  } finally {
    if (envBackup.tier === undefined) delete process.env.BIOAGENT_MODEL_STANDARD;
    else process.env.BIOAGENT_MODEL_STANDARD = envBackup.tier;
    if (envBackup.models === undefined) delete process.env.BIOMNI_LLM_MODEL;
    else process.env.BIOMNI_LLM_MODEL = envBackup.models;
    if (envBackup.source === undefined) delete process.env.BIOMNI_SOURCE;
    else process.env.BIOMNI_SOURCE = envBackup.source;
    if (envBackup.key === undefined) delete process.env.BIOMNI_CUSTOM_API_KEY;
    else process.env.BIOMNI_CUSTOM_API_KEY = envBackup.key;
  }
});

type SavedEnv = {
  chat?: string;
  protocol?: string;
  kernel?: string;
  model?: string;
  source?: string;
  key?: string;
  deepseek?: string;
  llm?: string;
};

function routeProviderToLocalModel(): SavedEnv {
  const saved: SavedEnv = {
    chat: process.env.BIOMNI_CHAT_LLM,
    protocol: process.env.BIOMNI_AGENT_PROTOCOL,
    kernel: process.env.BIOMNI_A1_KERNEL,
    model: process.env.BIOMNI_LLM_MODEL,
    source: process.env.BIOMNI_SOURCE,
    key: process.env.BIOMNI_CUSTOM_API_KEY,
    deepseek: process.env.DEEPSEEK_API_KEY,
    llm: process.env.LLM_API_KEY,
  };
  process.env.BIOMNI_CHAT_LLM = "1";
  delete process.env.BIOMNI_AGENT_PROTOCOL;
  delete process.env.BIOMNI_A1_KERNEL;
  process.env.BIOMNI_LLM_MODEL = "synthetic-model";
  process.env.BIOMNI_SOURCE = "openai";
  process.env.BIOMNI_CUSTOM_API_KEY = "synthetic-key";
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.LLM_API_KEY;
  return saved;
}

function restoreEnv(saved: SavedEnv): void {
  const put = (key: string, value: string | undefined) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  put("BIOMNI_CHAT_LLM", saved.chat);
  put("BIOMNI_AGENT_PROTOCOL", saved.protocol);
  put("BIOMNI_A1_KERNEL", saved.kernel);
  put("BIOMNI_LLM_MODEL", saved.model);
  put("BIOMNI_SOURCE", saved.source);
  put("BIOMNI_CUSTOM_API_KEY", saved.key);
  put("DEEPSEEK_API_KEY", saved.deepseek);
  put("LLM_API_KEY", saved.llm);
}

test("fail-closed: the engine turn surfaces the refusal instead of a completed reply", async () => {
  const realFetch = globalThis.fetch;
  const saved = routeProviderToLocalModel();
  globalThis.fetch = (async () => jsonResponse(400, TOOLS_REJECTED)) as typeof globalThis.fetch;
  try {
    const { runZhisheng } = await import("../src/lib/agent/engine");
    await assert.rejects(
      () => runZhisheng({ query: "请分析这批数据", userId: USER, disableFallbacks: true }),
      (error: unknown) => {
        assert.ok(error instanceof FallbackDisabledError);
        assert.equal(error.message, FALLBACK_DISABLED);
        return true;
      },
    );
  } finally {
    globalThis.fetch = realFetch;
    restoreEnv(saved);
  }
});

test("default behaviour: the same turn still returns its soft 'model unavailable' reply", async () => {  const realFetch = globalThis.fetch;
  const saved = routeProviderToLocalModel();
  globalThis.fetch = (async () => jsonResponse(400, TOOLS_REJECTED)) as typeof globalThis.fetch;
  try {
    const { runZhisheng } = await import("../src/lib/agent/engine");
    const result = await runZhisheng({ query: "请分析这批数据", userId: USER });
    // Pre-change behaviour, asserted so the fail-closed switch cannot silently
    // change the default: the rejection is softened into a reply.
    assert.match(result.reply, /科研模型暂时不可用|temporarily unavailable/);
  } finally {
    globalThis.fetch = realFetch;
    restoreEnv(saved);
  }
});

test("a refused turn is recorded as failed and projects the stable code", async () => {
  let stored = "{}";
  const db = {
    conversation: {
      findFirst: async () => ({ id: "conv-refused", context: stored }),
      update: async (args: { data: { context: string } }) => {
        stored = args.data.context;
        return { id: "conv-refused" };
      },
    },
    message: { findFirst: async () => null },
  } as unknown as PublicTaskTurnDb;

  await executePublicTaskTurn(
    { conversationId: "conv-refused", userId: "u-refused", userMessageId: "m-1", prompt: "分析" },
    {
      db,
      run: async () => {
        throw new FallbackDisabledError();
      },
    },
  );

  const { taskErrorFromContext, taskTurnFromContext } = await import("../src/lib/api-keys/public-view");
  assert.equal(taskTurnFromContext(stored)?.status, "failed");
  assert.equal(taskTurnFromContext(stored)?.error, FALLBACK_DISABLED);
  assert.deepEqual(taskErrorFromContext(stored), {
    type: "invalid_request_error",
    code: "fallback_disabled",
    message: "fallback_disabled",
  });
});
