/**
 * Fixture-DB end-to-end harness for the strict A1 path, without a provider or
 * a real worker:
 *
 *   route POST /api/chat/stream
 *     -> runZhisheng -> runStrictA1Turn
 *        -> fake OpenAI-compatible SSE model (global fetch router)
 *        -> createA1WorkerExecutor -> real node:http fake worker
 *
 * It proves the turn returns the solution with compact A1 events, that no
 * plan/approval card is created (strict A1 never drafts), and that the stream
 * route frames live A1 events as SSE `a1` events that the browser transport
 * dispatches to onA1Event.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertNoPlanLayer } from "./support/plan-layer";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PrismaClient } from "@prisma/client";
import type { A1Event } from "../src/lib/agent/biomni/a1-loop";
import { startFakeWorker, type FakeWorker } from "./helpers/a1-fake-worker";

const USER = "u-a1-strict-e2e";
const PHONE = "13900000901";
const TOKEN = "a1-strict-engine-fixture-token-0123456789";
const LLM_BASE = "http://127.0.0.1:9911/v1";
const LLM_KEY = "a1-strict-engine-fixture-key";
const SESSION_TOKEN = "a1-strict-route-session-token-0123456789";

let dbDir = "";
let client: PrismaClient;
let engineClient: PrismaClient;
let runZhisheng: typeof import("../src/lib/agent/engine").runZhisheng;
let streamZhisheng: typeof import("../src/lib/agent/stream-client").streamZhisheng;
let hashSessionToken: typeof import("../src/lib/auth").hashSessionToken;
let worker: FakeWorker;
let originalEnv: NodeJS.ProcessEnv;
let originalFetch: typeof fetch;
const realFetch = globalThis.fetch;

/** The model's scripted answers, one per A1 round, in order. */
let script: string[] = [];
let scriptIndex = 0;
let replayBody: string | null = null;
const llmRequests: string[] = [];

function sseModelResponse(text: string): Response {
  const encoder = new TextEncoder();
  const frames = [
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [], usage: { total_tokens: 11 } })}\n\n`,
    "data: [DONE]\n\n",
  ].join("");
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(frames));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function setScript(steps: string[]) {
  script = steps;
  scriptIndex = 0;
  llmRequests.length = 0;
}

function routeTurn(query: string) {
  return new Request("http://127.0.0.1:43127/api/chat/stream", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `zs_session=${SESSION_TOKEN}` },
    body: JSON.stringify({ query }),
  });
}

type SseFrame = { event: string; data: Record<string, unknown> };

function parseFrames(text: string): SseFrame[] {
  const frames: SseFrame[] = [];
  for (const chunk of text.split("\n\n")) {
    if (!chunk.trim()) continue;
    let event = "message";
    const dataLines: string[] = [];
    for (const line of chunk.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) continue;
    frames.push({ event, data: JSON.parse(dataLines.join("\n")) as Record<string, unknown> });
  }
  return frames;
}

const eventTypes = (events: A1Event[]) => events.map((event) => event.type);

/**
 * Live frames carry token-level thinking deltas, and the DSML stream filter
 * holds back a fixed tail of the chunk to spot a marker split across chunks, so
 * one round can arrive as more than one `thinking` frame. Merge consecutive
 * deltas of the same round exactly like the UI and the stored trace do.
 */
function mergeThinking<T extends { type: string; round?: number; text?: string }>(events: T[]): T[] {
  const merged: T[] = [];
  for (const event of events) {
    const last = merged[merged.length - 1];
    if (event.type === "thinking" && last?.type === "thinking" && last.round === event.round) {
      merged[merged.length - 1] = { ...last, text: `${last.text ?? ""}${event.text ?? ""}` };
      continue;
    }
    merged.push(event);
  }
  return merged;
}

before(async () => {
  originalEnv = { ...process.env };
  originalFetch = globalThis.fetch;
  dbDir = mkdtempSync(join(tmpdir(), "biomni-a1-strict-e2e-"));
  const dbPath = join(dbDir, "strict.db").replace(/\\/g, "/");
  writeFileSync(dbPath, "");

  for (const key of Object.keys(process.env)) {
    if (/^(BIOMNI_|LLM_|DEEPSEEK_|ANTHROPIC_|OPENAI_|BIOMNI_AGENT_PROTOCOL|BIOMNI_A1_)/.test(key)) delete process.env[key];
  }
  Object.assign(process.env, {
    DATABASE_URL: `file:${dbPath}`,
    NODE_ENV: "test",
    BIOMNI_TEST_MODE: "1",
    BIOMNI_CHAT_LLM: "1",
    BIOMNI_CONTROL_PROXY: "0",
    BIOMNI_SOURCE: "Custom",
    BIOMNI_LLM: "a1-strict-e2e-model",
    BIOMNI_CUSTOM_BASE_URL: LLM_BASE,
    BIOMNI_CUSTOM_API_KEY: LLM_KEY,
  });

  worker = await startFakeWorker((request) => {
    if (request.method === "DELETE") return { status: 200, body: "{}" };
    return { status: 200, body: JSON.stringify({ status: "completed", text: "42\n" }) };
  });
  Object.assign(process.env, {
    BIOMNI_AGENT_PROTOCOL: "biomni-a1",
    BIOMNI_A1_CHAT_URL: worker.baseUrl,
    BIOMNI_A1_CHAT_TOKEN: TOKEN,
    BIOMNI_A1_CHAT_TIMEOUT_MS: "5000",
  });

  // The only provider in this process is the scripted SSE stub below; every
  // other request (the worker) goes to the real local HTTP server.
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith("/chat/completions")) {
      llmRequests.push(url);
      const text = script[Math.min(scriptIndex, script.length - 1)] ?? "";
      scriptIndex += 1;
      return sseModelResponse(text);
    }
    if (url === "/api/chat/stream") {
      if (replayBody === null) throw new Error("no captured stream to replay");
      return new Response(replayBody, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    return realFetch(input as RequestInfo, init);
  }) as typeof fetch;

  execFileSync(process.execPath,
    [join(process.cwd(), "node_modules", "prisma", "build", "index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: process.env, stdio: "pipe" });

  const prismaModule = await import("@prisma/client");
  client = new prismaModule.PrismaClient();
  ({ prisma: engineClient } = await import("../src/lib/db"));
  ({ runZhisheng } = await import("../src/lib/agent/engine"));
  ({ streamZhisheng } = await import("../src/lib/agent/stream-client"));
  ({ hashSessionToken } = await import("../src/lib/auth"));

  await client.user.create({
    data: { id: USER, nickname: USER, orgName: "fixture", phone: PHONE, wallet: { create: { availableFen: 20000, frozenFen: 0 } } },
  });
  await client.project.create({ data: { userId: USER, name: "fixture" } });
});

after(async () => {
  globalThis.fetch = originalFetch;
  if (client) await client.$disconnect();
  if (engineClient && engineClient !== client) await engineClient.$disconnect();
  if (worker) await worker.close();
  process.env = originalEnv;
  if (dbDir) rmSync(dbDir, { recursive: true, force: true });
});

describe("strict A1 through runZhisheng with a fixture DB", () => {
  it("returns the solution with compact A1 events and drafts no plan", async () => {
    setScript([
      "<think>I will compute the sum.</think><execute>print(40 + 2)</execute>",
      "<think>The observation shows 42.</think><solution>The sum is 42.</solution>",
    ]);
    const conversation = await client.conversation.create({
      data: { userId: USER, projectId: (await client.project.findFirstOrThrow({ where: { userId: USER } })).id },
    });

    const result = await runZhisheng({
      query: "What is 40 + 2?",
      userId: USER,
      conversationId: conversation.id,
    });

    assert.equal(result.reply, "The sum is 42.");
    assert.deepEqual(result.cards, [], "the strict turn returns no plan/approval/clarification card");
    assert.equal(result.decision.action, "explain");
    assert.deepEqual(eventTypes(result.a1Events ?? []), ["thinking", "execute", "observation", "thinking", "solution"]);
    assert.equal(llmRequests.length, 2, "the scripted model answered both rounds");
    assert.ok(llmRequests.every((url) => url.endsWith("/chat/completions")));

    const observation = (result.a1Events ?? []).find((event) => event.type === "observation");
    assert.ok(observation && observation.type === "observation");
    if (observation) assert.match(observation.text, /42/);

    // The turn really went through the worker HTTP seam: one exec + one DELETE.
    const exec = worker.requests.filter((request) => request.path === "/v1/chat/a1/exec");
    const deletes = worker.requests.filter((request) => request.method === "DELETE");
    assert.equal(exec.length, 1);
    assert.equal(exec[0].authorization, `Bearer ${TOKEN}`);
    assert.equal(exec[0].json?.language, "python");
    assert.equal(exec[0].json?.code, "print(40 + 2)");
    assert.equal(deletes.length, 1);
    assert.equal(deletes[0].path, `/v1/chat/a1/session/${conversation.id}`);

    // Nothing plan-shaped was persisted for this user or thread.
    await assertNoPlanLayer(client, "strict A1 writes no plan row");
    const assistant = await client.message.findFirstOrThrow({
      where: { conversationId: conversation.id, role: "assistant" },
      orderBy: { createdAt: "desc" },
    });
    const payload = JSON.parse(assistant.payload) as { cards?: unknown[]; a1Events?: unknown[] };
    assert.deepEqual(payload.cards, []);
    assert.equal(payload.a1Events?.length, 5);
  });
});

describe("strict A1 SSE route contract", () => {
  it("emits 'a1' frames (not plan cards) and the browser transport dispatches them", async () => {
    setScript([
      "<think>I will compute the sum.</think><execute>print(40 + 2)</execute>",
      "<think>The observation shows 42.</think><solution>The sum is 42.</solution>",
    ]);
    await client.session.create({
      data: { userId: USER, tokenHash: hashSessionToken(SESSION_TOKEN), expiresAt: new Date(Date.now() + 3_600_000) },
    });
    const { POST } = await import("../src/app/api/chat/stream/route");

    const response = await POST(routeTurn("What is 40 + 2, streamed?"));
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
    const captured = await response.text();
    const frames = parseFrames(captured);

    assert.deepEqual(frames.map((frame) => frame.event).slice(0, 1), ["stage"]);
    assert.ok(!frames.some((frame) => frame.event === "error"), captured.slice(-500));

    const a1 = frames.filter((frame) => frame.event === "a1").map((frame) => frame.data as unknown as A1Event);
    const merged = mergeThinking(a1);
    assert.deepEqual(merged.map((event) => event.type), ["thinking", "execute", "observation", "thinking", "solution"]);
    assert.equal(llmRequests.length, 2);
    const execute = merged[1];
    assert.equal(execute.type, "execute");
    if (execute.type === "execute") assert.equal(execute.code, "print(40 + 2)");
    const solution = merged[4];
    assert.equal(solution.type, "solution");
    if (solution.type === "solution") assert.equal(solution.text, "The sum is 42.");
    // The round's thinking survives the split: nothing was dropped or duplicated.
    if (merged[0].type === "thinking") assert.match(merged[0].text, /I will compute the sum\./);
    if (merged[3].type === "thinking") assert.match(merged[3].text, /The observation shows 42\./);

    const reply = frames.find((frame) => frame.event === "reply");
    assert.equal((reply?.data as { reply?: string } | undefined)?.reply, "The sum is 42.");
    const cards = frames.find((frame) => frame.event === "cards");
    assert.deepEqual((cards?.data as { cards?: unknown[] } | undefined)?.cards, []);
    const done = frames.find((frame) => frame.event === "done");
    assert.ok(done, "the stream terminates with a done frame");
    assert.equal(typeof (done?.data as { conversationId?: unknown }).conversationId, "string");

    // The client switch (`case "a1"` in stream-client) sees exactly the frames
    // the real route produced: replay the captured bytes through the transport.
    replayBody = captured;
    const seen: A1Event[] = [];
    let clientReply = "";
    let doneCount = 0;
    const settled = await new Promise<{ conversationId?: string }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("stream transport never settled")), 10_000);
      streamZhisheng({ query: "replay" }, {
        onA1Event: (event) => seen.push(event as unknown as A1Event),
        onReply: (text) => { clientReply = text; },
        onDone: (payload) => { doneCount += 1; clearTimeout(timer); resolve(payload); },
        onError: (error) => { clearTimeout(timer); reject(new Error(error.message)); },
      });
    });
    replayBody = null;

    assert.deepEqual(mergeThinking(seen).map((event) => event.type), ["thinking", "execute", "observation", "thinking", "solution"]);
    assert.equal(clientReply, "The sum is 42.");
    assert.equal(doneCount, 1);
    assert.equal(typeof settled.conversationId, "string");
  });
});

describe("explicit A1 transport with missing connection settings", () => {
  for (const transport of ["kernel", "loop"] as const) {
    it(`preserves the message and reports ${transport} configuration before dispatch`, async () => {
      const env = { ...process.env };
      const wallet = await client.userWallet.findUniqueOrThrow({ where: { userId: USER } });
      const requestCount = worker.requests.length;
      setScript([]);
      try {
        delete process.env.BIOMNI_A1_CHAT_TOKEN;
        process.env.BIOMNI_A1_KERNEL = transport === "kernel" ? "upstream" : "off";
        const query = `What is 6 × 7? Check ${transport} configuration.`;
        const result = await runZhisheng({ query, userId: USER });
        assert.match(result.reply, transport === "kernel" ? /A1 kernel connection/ : /A1 worker connection/);
        assert.equal(llmRequests.length, 0);
        assert.equal(worker.requests.length, requestCount);
        assert.ok(result.cards.every(card => card.kind === "notice"));

        const messages = await client.message.findMany({ where: { conversationId: result.conversationId } });
        assert.equal(messages.length, 2);
        const user = messages.find(message => message.role === "user");
        const assistant = messages.find(message => message.role === "assistant");
        assert.equal(user?.content, query);
        assert.ok(user && assistant);
        assert.equal(JSON.parse(user.payload).dialogueModelSnapshot, undefined);
        const { messageTraceEvents } = await import("../src/lib/agent/chat-message-view");
        assert.ok(messageTraceEvents(assistant.payload).some(event =>
          event.type === "error" && event.code === "a1_configuration_unavailable"));
        await assertNoPlanLayer(client, "the run is not bound to a plan");
        assert.equal(await client.job.count({ where: { userId: USER } }), 0);
        assert.equal(await client.agentRun.count({ where: { userId: USER } }), 0);
        assert.deepEqual(await client.userWallet.findUnique({ where: { userId: USER } }), wallet);
      } finally {
        process.env = env;
      }
    });
  }
});

describe("kernel provider balance errors", () => {
  it("keeps the provider balance diagnosis out of the user response and trace", async () => {
    const previousFetch = globalThis.fetch;
    const previousError = console.error;
    const savedKernel = {
      BIOMNI_A1_KERNEL: process.env.BIOMNI_A1_KERNEL,
      BIOMNI_A1_KERNEL_URL: process.env.BIOMNI_A1_KERNEL_URL,
      BIOMNI_A1_KERNEL_TOKEN: process.env.BIOMNI_A1_KERNEL_TOKEN,
    };
    Object.assign(process.env, {
      BIOMNI_A1_KERNEL: "upstream",
      BIOMNI_A1_KERNEL_URL: "http://127.0.0.1:9912",
      BIOMNI_A1_KERNEL_TOKEN: TOKEN,
    });
    const sensitive = "fixture-secret-provider-response";
    const logs: unknown[][] = [];
    let code = "a1_kernel_provider_insufficient_balance";
    let posted = 0;
    globalThis.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.port !== "9912") return previousFetch(input, init);
      if (url.pathname.endsWith("/files")) return Response.json({ files: [] });
      assert.equal(url.pathname, "/v1/chat/a1/kernel/turn");
      assert.equal(init?.method, "POST");
      posted += 1;
      return new Response(`event: error\ndata: ${JSON.stringify({ code, message: sensitive, retryable: true })}\n\n`,
        { headers: { "content-type": "text/event-stream" } });
    };
    console.error = (...args) => { logs.push(args); };
    try {
      const exact = await runZhisheng({ query: "请帮我计算七加一。", userId: USER });
      assert.match(exact.reply, /科研模型暂时不可用/);
      assert.ok(exact.cards.some((card) => card.kind === "notice" && card.text === exact.reply));
      assert.ok(exact.traceEvents?.some((event) => event.type === "error" && event.code === "scientific_model_unavailable"));
      const stored = await client.message.findFirstOrThrow({
        where: { conversationId: exact.conversationId, role: "assistant" },
        orderBy: { createdAt: "desc" },
      });
      assert.doesNotMatch(JSON.stringify({ exact, stored }),
        /额度不足|余额不足|insufficient.balance|fixture-secret-provider-response/i);
      assert.match(JSON.stringify(logs), /a1_kernel_provider_insufficient_balance/);
      code = "a1_kernel_turn_failed";
      const ordinary = await runZhisheng({ query: "请帮我计算七加一。", userId: USER });
      assert.match(ordinary.reply, /科研模型暂时不可用/);
      assert.doesNotMatch(ordinary.reply, /额度不足/);
      assert.doesNotMatch(JSON.stringify(ordinary) + JSON.stringify(logs), new RegExp(sensitive));
      assert.equal(posted, 2);
      await assertNoPlanLayer(client, "strict A1 writes no plan row");
    } finally {
      globalThis.fetch = previousFetch;
      console.error = previousError;
      for (const [key, value] of Object.entries(savedKernel)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});

describe("kernel transport through runZhisheng", () => {
  it("returns the upstream kernel's solution and events with no plan, no local model call and no loop worker", async () => {
    const previousFetch = globalThis.fetch;
    const savedKernel = {
      BIOMNI_A1_KERNEL: process.env.BIOMNI_A1_KERNEL,
      BIOMNI_A1_KERNEL_URL: process.env.BIOMNI_A1_KERNEL_URL,
      BIOMNI_A1_KERNEL_TOKEN: process.env.BIOMNI_A1_KERNEL_TOKEN,
    };
    Object.assign(process.env, {
      BIOMNI_A1_KERNEL: "upstream",
      BIOMNI_A1_KERNEL_URL: "http://127.0.0.1:9912",
      BIOMNI_A1_KERNEL_TOKEN: TOKEN,
    });
    const kernelEvents = [
      { type: "thinking", round: 0, text: "Compute the sum." },
      { type: "execute", round: 0, code: "print(40 + 2)" },
      { type: "observation", round: 0, text: "42\n" },
      { type: "thinking", round: 1, text: "The observation shows 42." },
      { type: "solution", round: 1, text: "The kernel says 42." },
    ];
    const posted: Array<Record<string, unknown>> = [];
    const llmBefore = llmRequests.length;
    const workerBefore = worker.requests.length;
    globalThis.fetch = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.port !== "9912") return previousFetch(input, init);
      if (url.pathname.endsWith("/files")) return Response.json({ files: [] });
      if (init?.method === "DELETE") return Response.json({ cancelled: true });
      assert.equal(url.pathname, "/v1/chat/a1/kernel/turn");
      posted.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      const frames = [
        ...kernelEvents.map((event) => `event: a1\ndata: ${JSON.stringify(event)}\n\n`),
        `event: reply\ndata: ${JSON.stringify({ reply: "The kernel says 42." })}\n\n`,
        `event: done\ndata: ${JSON.stringify({ mode: "biomni-a1-kernel", rounds: 2, reply: "The kernel says 42." })}\n\n`,
      ].join("");
      return new Response(frames, { headers: { "content-type": "text/event-stream" } });
    };
    try {
      const result = await runZhisheng({ query: "What is 40 + 2? Use the kernel.", userId: USER });
      assert.equal(result.reply, "The kernel says 42.");
      assert.deepEqual(result.cards, []);
      assert.deepEqual(eventTypes(result.a1Events ?? []), ["thinking", "execute", "observation", "thinking", "solution"]);
      assert.equal(posted.length, 1);
      assert.equal(posted[0].query, "What is 40 + 2? Use the kernel.");
      assert.equal(llmRequests.length, llmBefore, "the kernel owns the model call; the web process makes none");
      assert.equal(worker.requests.length, workerBefore, "kernel mode never touches the loop worker");
      await assertNoPlanLayer(client, "strict A1 writes no plan row");
      const stored = await client.message.findFirstOrThrow({
        where: { conversationId: result.conversationId, role: "assistant" },
        orderBy: { createdAt: "desc" },
      });
      const payload = JSON.parse(stored.payload) as { a1Events?: unknown[] };
      assert.equal(payload.a1Events?.length, 5);
    } finally {
      globalThis.fetch = previousFetch;
      for (const [key, value] of Object.entries(savedKernel)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
