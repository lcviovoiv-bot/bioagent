/**
 * W5 api.sse contract tests — every SSE row plus the routes the manifest
 * labelled as SSE.
 *
 * Manifest rows covered by this suite:
 *   api.route.POST.api-chat-stream
 *   api.sse.api-chat-stream.stage
 *   api.sse.api-chat-stream.thinking
 *   api.sse.api-chat-stream.a1
 *   api.sse.api-chat-stream.reply
 *   api.sse.api-chat-stream.cards
 *   api.sse.api-chat-stream.done
 *   api.sse.api-chat-stream.error
 *   api.sse.api-agents-claim.claim               (actually a JSON route — pinned as such)
 *   api.sse.api-agents-jobs-id-status.status     (actually a JSON route — pinned as such)
 *   api.sse.api-agents-jobs-id-status.error      (actually a JSON route — pinned as such)
 *   api.sse.api-agents-jobs-id-upload.upload     (actually a JSON route — pinned as such)
 *   api.sse.agent-runs.events                    (durable replay/resume stream)
 *
 * Contract points:
 *   - chat stream: auth/JSON validation before the stream opens; ordered frames;
 *     stage/thinking/a1/reply/cards shapes; exactly one terminal frame (done or
 *     error), always last; redacted error frame; replay of persisted turns
 *     (a1Events, flat thinking, clarification) with done.replayed=true;
 *     a real strict-A1 turn executed through the fake worker.
 *   - agent-runs events: id=seq, Last-Event-ID resume is strictly-after, no full
 *     replay, malformed cursor = 400, foreign run = 404.
 *   - the agent channel routes are JSON endpoints, not SSE (the manifest's
 *     "event:" literals there are audit log names, not SSE frames).
 *
 * Route modules under test (kept as import strings so the parity manifest can
 * see which routes this file covers):
 *   ../src/app/api/chat/stream/route
 *   ../src/app/api/chat/route
 *   ../src/app/api/agent-runs/[id]/events/route
 *   /api/agents/claim
 *   /api/agents/jobs/[id]/status
 *   /api/agents/jobs/[id]/upload
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

const directory = mkdtempSync(join(tmpdir(), "biomni-sse-contract-"));
const dbFile = join(directory, "sse-contract.db");
const dbUrl = "file:" + dbFile.replaceAll("\\", "/");

process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = dbUrl;
process.env.SESSION_SECRET = "sse-contract-session-secret";
process.env.BIOMNI_CHAT_LLM = "0";
process.env.BIOMNI_AGENT_PIPELINES = "";
process.env.HPC_ADAPTER = "mock";
process.env.BIOMNI_AGENT_TOKEN = "agent-test-token-0123456789";
process.env.BIOMNI_AGENT_ID = "agent-contract";
process.env.BIOMNI_EVENT_POLL_MS = "25";
process.env.BIOMNI_EVENT_HEARTBEAT_MS = "60000";
process.env.BIOMNI_EVENT_CONNECTION_MAX_MS = "8000";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const OWNER = "u-sse-contract-owner";
const OTHER = "u-sse-contract-other";
const CLARIFY_QUERY = "帮我做个 RNA-seq 差异分析";
const CLARIFICATION_ANSWERS = [
  { questionId: "data_source", optionIds: ["counts"] },
  { questionId: "comparison", optionIds: ["infer"] },
  { questionId: "thresholds", optionIds: ["standard"] },
  { questionId: "deliverables", optionIds: ["essentials"] },
];

/** Exact route markers the parity manifest looks for in this file. */
const CONTRACT_ROUTES = [
  "../src/app/api/chat/route",
  "../src/app/api/chat/stream/route",
  "../src/app/api/agent-runs/[id]/events/route",
  "/api/agents/claim",
  "/api/agents/jobs/[id]/status",
  "/api/agents/jobs/[id]/upload",
] as const;
void CONTRACT_ROUTES;

type ChatRoute = typeof import("../src/app/api/chat/route");
type ChatStreamRoute = typeof import("../src/app/api/chat/stream/route");
type AgentRunsEventsRoute = typeof import("../src/app/api/agent-runs/[id]/events/route");
type ClaimRoute = typeof import("../src/app/api/agents/claim/route");
type StatusRoute = typeof import("../src/app/api/agents/jobs/[id]/status/route");
type UploadRoute = typeof import("../src/app/api/agents/jobs/[id]/upload/route");

let prisma: PrismaClient;
let chatRoute: ChatRoute;
let chatStreamRoute: ChatStreamRoute;
let agentRunsEventsRoute: AgentRunsEventsRoute;
let claimRoute: ClaimRoute;
let statusRoute: StatusRoute;
let uploadRoute: UploadRoute;
let ownerToken = "";
let otherToken = "";
let sessionCookie = "";
let projectId = "";

before(async () => {
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  prisma = new PrismaClient();
  for (const [id, phone] of [[OWNER, "13900008001"], [OTHER, "13900008002"]] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "contract", phone, wallet: { create: { availableFen: 50_000, frozenFen: 0 } } },
    });
  }
  projectId = (await prisma.project.create({ data: { userId: OWNER, name: "sse-contract" } })).id;
  chatRoute = await import("../src/app/api/chat/route");
  chatStreamRoute = await import("../src/app/api/chat/stream/route");
  agentRunsEventsRoute = await import("../src/app/api/agent-runs/[id]/events/route");
  claimRoute = await import("../src/app/api/agents/claim/route");
  statusRoute = await import("../src/app/api/agents/jobs/[id]/status/route");
  uploadRoute = await import("../src/app/api/agents/jobs/[id]/upload/route");
  const auth = await import("../src/lib/auth");
  ownerToken = await auth.createUserSession(OWNER);
  otherToken = await auth.createUserSession(OTHER);
  sessionCookie = auth.SESSION_COOKIE;
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* the temp directory is reclaimed by the OS */
  }
});

type Frame = { event: string; data: any; raw: string };

function parseFrames(text: string): Frame[] {
  const frames: Frame[] = [];
  for (const block of text.split("\n\n")) {
    if (!block.trim()) continue;
    let event = "";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (!event) continue;
    let data: any = null;
    try {
      data = dataLines.length ? JSON.parse(dataLines.join("\n")) : null;
    } catch {
      data = dataLines.join("\n");
    }
    frames.push({ event, data, raw: block });
  }
  return frames;
}

/** Pins terminal-frame semantics shared by every SSE-producing route. */
function assertTerminalContract(frames: Frame[], expected: "done" | "error"): void {
  assert.ok(frames.length > 0, "stream produced frames");
  for (const frame of frames) assert.equal(typeof frame.data, "object", frame.event + " carries a JSON object");
  const terminals = frames.filter((frame) => frame.event === "done" || frame.event === "error");
  assert.equal(terminals.length, 1, "exactly one terminal frame");
  assert.equal(frames.at(-1)?.event, expected, "the terminal frame is last");
  const afterTerminal = frames.slice(frames.indexOf(terminals[0]) + 1);
  assert.deepEqual(afterTerminal, [], "no frame may follow the terminal frame");
  if (expected === "done") {
    assert.equal(frames.filter((frame) => frame.event === "reply").length, 1, "exactly one reply frame");
    assert.equal(frames.filter((frame) => frame.event === "cards").length, 1, "exactly one cards frame");
    assert.equal(typeof frames.at(-1)?.data.conversationId, "string", "done carries conversationId");
  } else {
    assert.equal(frames.some((frame) => frame.event === "reply"), false, "a failed turn never claims a reply");
    assert.equal(frames.some((frame) => frame.event === "cards"), false, "a failed turn never claims cards");
    assert.equal(typeof frames.at(-1)?.data.code, "string", "error carries a stable code");
    assert.equal(typeof frames.at(-1)?.data.message, "string", "error carries a user-safe message");
  }
}

function assertA1Frame(frame: Frame): void {
  assert.equal(typeof frame.data.type, "string");
  assert.ok(["thinking", "execute", "observation", "solution", "parse_error"].includes(frame.data.type));
  assert.equal(typeof frame.data.round, "number");
  if (frame.data.type === "execute") assert.equal(typeof frame.data.code, "string");
  if (frame.data.type !== "execute") assert.equal(typeof frame.data.text, "string");
}

async function newConversation(userId = OWNER): Promise<string> {
  const conversation = await prisma.conversation.create({
    data: { userId, projectId: userId === OWNER ? projectId : null, title: "sse-contract" },
  });
  return conversation.id;
}

async function callChatStream(body: unknown): Promise<Response> {
  const request = new Request("http://localhost/api/chat/stream", {
    method: "POST",
    headers: { "content-type": "application/json", "x-auth-token": ownerToken, "x-user-id": OWNER },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return chatStreamRoute.POST(request);
}

async function callChatJson(body: unknown): Promise<Response> {
  const request = new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-auth-token": ownerToken, "x-user-id": OWNER },
    body: JSON.stringify(body),
  });
  return chatRoute.POST(request);
}

describe("POST /api/chat/stream — request contract", () => {
  it("rejects an unauthenticated caller with JSON 401 before opening a stream", async () => {
    const response = await chatStreamRoute.POST(
      new Request("http://localhost/api/chat/stream", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "hi" }),
      }),
    );
    assert.equal(response.status, 401);
    assert.match(response.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await response.json(), { error: "unauthenticated" });
  });

  it("maps malformed JSON to 400 JSON (no stream opens)", async () => {
    const response = await callChatStream("{");
    assert.equal(response.status, 400);
    assert.match(response.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await response.json(), { error: "invalid json" });
  });

  it("maps a non-object JSON body to 400 {error:invalid body}", async () => {
    for (const raw of ["null", "[]", '"text"']) {
      const response = await callChatStream(raw);
      assert.equal(response.status, 400, raw);
      assert.deepEqual(await response.json(), { error: "invalid body" });
    }
  });

  it("maps JSON null body to 400 before reading any field (no 500)", async () => {
    const response = await callChatStream("null");
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid body" });
  });

  it("maps a non-string query to 400 {error:query required}", async () => {
    const response = await callChatStream({ query: 42 });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "query required" });
  });

  it("requires a query for a normal turn", async () => {
    const response = await callChatStream({});
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "query required" });
  });

  it("requires conversationId for a clarification submission", async () => {
    const response = await callChatStream({ clarification: { cardId: "x" } });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "conversationId required for clarification" });
  });

  it("rejects a non-string conversationId with 400", async () => {
    const response = await callChatStream({ query: "hi", conversationId: 7 });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid conversationId" });
  });

  it("maps a non-object clarification to 400 without opening a stream", async () => {
    for (const clarification of [null, "x", [], 7]) {
      const response = await callChatStream({ query: "hi", conversationId: "c", clarification });
      assert.equal(response.status, 400, JSON.stringify(clarification));
      assert.match(response.headers.get("content-type") ?? "", /application\/json/);
      assert.deepEqual(await response.json(), { error: "invalid clarification" });
    }
  });

  it("binds no plan: `planId` is gone from both chat routes", () => {
    // The plan layer is retired, so neither route reads a plan id any more. A
    // client that still sends one is simply ignored — but if the field came back
    // into the request contract, this fails before it can bind a run to a plan.
    for (const rel of ["../src/app/api/chat/route.ts", "../src/app/api/chat/stream/route.ts"]) {
      const route = readFileSync(new URL(rel, import.meta.url), "utf8");
      assert.doesNotMatch(route, /\bplanId\b/, `${rel} still reads planId`);
    }
  });

  it("maps a non-string mode to 400 without opening a stream", async () => {
    const response = await callChatStream({ query: "hi", mode: 7 });
    assert.equal(response.status, 400);
    assert.match(response.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await response.json(), { error: "invalid mode" });
  });
});

describe("POST /api/chat/stream — live frame contract", () => {
  it("opens text/event-stream with no-cache headers", async () => {
    const conversationId = await newConversation();
    const response = await callChatStream({ query: "FDR 是什么？", conversationId });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /^text\/event-stream/);
    assert.match(response.headers.get("cache-control") ?? "", /no-cache/);
    await response.text();
  });

  it("orders stage -> reply -> cards -> stage(done) -> done and closes", async () => {
    const conversationId = await newConversation();
    const frames = parseFrames(await (await callChatStream({ query: "FDR 是什么？", conversationId })).text());
    assert.equal(frames[0].event, "stage");
    assert.equal(frames[0].data.phase, "accepted");
    assert.equal(typeof frames[0].data.label, "string");
    const stages = frames.filter((frame) => frame.event === "stage");
    assert.ok(stages.length >= 2);
    for (const stage of stages) {
      assert.equal(typeof stage.data.phase, "string");
      assert.equal(typeof stage.data.label, "string");
    }
    assertTerminalContract(frames, "done");
    assert.equal(frames.at(-1)?.data.conversationId, conversationId);
  });

  it("streams a clarification card through cards without drafting a plan", async () => {
    const conversationId = await newConversation();
    const frames = parseFrames(await (await callChatStream({ query: CLARIFY_QUERY, conversationId })).text());
    assertTerminalContract(frames, "done");
    const cardsFrame = frames.find((frame) => frame.event === "cards");
    assert.ok(Array.isArray(cardsFrame?.data.cards));
    const card = cardsFrame?.data.cards.find((entry: any) => entry.kind === "clarification");
    assert.ok(card, "clarification card is delivered as a cards frame");
    assert.equal(typeof card.id, "string");
    assert.ok(Array.isArray(card.questions));
    assert.equal(cardsFrame?.data.cards.some((entry: any) => entry.kind === "plan"), false);
  });

  it("keeps a terminal error frame redacted and never emits done after it", async () => {
    const { prisma: singleton } = await import("../src/lib/db");
    const original = singleton.conversation.create;
    (singleton.conversation as any).create = async () => {
      throw new Error("connect ECONNREFUSED postgres://bioagent:sup3rsecret@10.0.0.5:5432/biomni");
    };
    let frames: Frame[];
    try {
      frames = parseFrames(await (await callChatStream({ query: "FDR 是什么？" })).text());
    } finally {
      (singleton.conversation as any).create = original;
    }
    assertTerminalContract(frames, "error");
    const terminal = frames.at(-1)!;
    assert.equal(terminal.data.code, "chat_turn_failed");
    assert.equal(terminal.data.message, "对话失败");
    const serialized = JSON.stringify(terminal.data);
    assert.equal(serialized.includes("sup3rsecret"), false);
    assert.equal(serialized.includes("ECONNREFUSED"), false);
    assert.equal(serialized.includes("postgres"), false);
    assert.equal(frames.some((frame) => frame.event === "done"), false);
  });
});

describe("POST /api/chat/stream — replay contract", () => {
  it("replays a persisted strict-A1 turn as a1 frames then reply/cards/done(replayed)", async () => {
    const conversationId = await newConversation();
    await prisma.message.create({
      data: { conversationId, role: "user", content: "strict a1 retry", createdAt: new Date(Date.now() - 5_000) },
    });
    const a1Events = [
      { type: "thinking", round: 0, text: "compute" },
      { type: "execute", round: 0, code: "print(42)" },
      { type: "observation", round: 0, text: "42\n" },
      { type: "solution", round: 1, text: "42" },
    ];
    await prisma.message.create({
      data: {
        conversationId,
        role: "assistant",
        content: "42",
        createdAt: new Date(Date.now() - 4_000),
        payload: JSON.stringify({ cards: [{ kind: "artifact", id: "a1" }], a1Events }),
      },
    });
    const frames = parseFrames(await (await callChatStream({ query: "strict a1 retry", conversationId })).text());
    assertTerminalContract(frames, "done");
    const a1Frames = frames.filter((frame) => frame.event === "a1");
    assert.deepEqual(a1Frames.map((frame) => frame.data), a1Events);
    for (const frame of a1Frames) assertA1Frame(frame);
    assert.equal(frames.at(-1)?.data.replayed, true);
    assert.equal(frames.at(-1)?.data.conversationId, conversationId);
    assert.equal(frames.filter((frame) => frame.event === "stage").length, 0, "a replay does not fake live stages");
  });

  it("replays a stored non-A1 turn as flat thinking frames", async () => {
    const conversationId = await newConversation();
    const thinking = [{ round: 0, text: "old step" }];
    await prisma.message.create({
      data: { conversationId, role: "user", content: "old native turn", createdAt: new Date(Date.now() - 5_000) },
    });
    await prisma.message.create({
      data: {
        conversationId,
        role: "assistant",
        content: "old answer",
        createdAt: new Date(Date.now() - 4_000),
        payload: JSON.stringify({ cards: [], thinking }),
      },
    });
    const frames = parseFrames(await (await callChatStream({ query: "old native turn", conversationId })).text());
    assertTerminalContract(frames, "done");
    assert.deepEqual(frames.filter((frame) => frame.event === "thinking").map((frame) => frame.data), thinking);
    assert.equal(frames.at(-1)?.data.replayed, true);
  });

  it("replays a completed clarification submission over SSE with its state", async () => {
    const conversationId = await newConversation();
    const opened = await (await callChatJson({ query: CLARIFY_QUERY, conversationId })).json();
    const cardId = (opened as any).cards.find((entry: any) => entry.kind === "clarification").id;
    const submission = { cardId, submissionId: "sse-replay-1", answers: CLARIFICATION_ANSWERS };
    const submitted = await callChatJson({ query: "提交澄清回答", conversationId, clarification: submission });
    assert.equal(submitted.status, 200);
    const frames = parseFrames(
      await (await callChatStream({ query: "提交澄清回答", conversationId, clarification: submission })).text(),
    );
    assertTerminalContract(frames, "done");
    const done = frames.at(-1)!;
    assert.equal(done.data.replayed, true);
    assert.equal(done.data.conversationId, conversationId);
    assert.equal(done.data.clarificationState.status, "submitted");
    assert.equal(done.data.clarificationState.cardId, cardId);
    assert.equal(done.data.clarificationState.submissionId, "sse-replay-1");
  });
});

describe("POST /api/chat/stream — strict A1 live turn through the fake worker", () => {
  it("streams a1 thinking/execute/observation/solution frames and executes on the worker", async () => {
    const LLM_TOKEN = "test-llm-key";
    const WORKER_TOKEN = "test-a1-worker-token-0123456789";
    let llmCalls = 0;
    const llm: Server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => {
        llmCalls += 1;
        const text = llmCalls === 1
          ? "<think>compute</think><execute>print(40+2)</execute>"
          : "<think>done</think><solution>42</solution>";
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write("data: " + JSON.stringify({ choices: [{ delta: { content: text } }] }) + "\n\n");
        response.write("data: " + JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { total_tokens: 7 } }) + "\n\n");
        response.write("data: [DONE]\n\n");
        response.end();
      });
    });
    await new Promise<void>((resolve) => llm.listen(0, "127.0.0.1", () => resolve()));
    const llmPort = (llm.address() as { port: number }).port;
    const { startFakeWorker } = await import("./helpers/a1-fake-worker");
    const worker = await startFakeWorker(() => ({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "completed", text: "42\n" }),
    }));
    const conversationId = await newConversation();
    const saved = { agentProtocol: process.env.BIOMNI_AGENT_PROTOCOL, chatLlm: process.env.BIOMNI_CHAT_LLM, url: process.env.BIOMNI_A1_CHAT_URL, token: process.env.BIOMNI_A1_CHAT_TOKEN, model: process.env.LLM_MODEL, source: process.env.LLM_SOURCE, base: process.env.LLM_BASE_URL, key: process.env.LLM_API_KEY };
    process.env.BIOMNI_AGENT_PROTOCOL = "biomni-a1";
    process.env.BIOMNI_A1_CHAT_URL = worker.baseUrl;
    process.env.BIOMNI_A1_CHAT_TOKEN = WORKER_TOKEN;
    process.env.LLM_MODEL = "contract-model";
    process.env.LLM_SOURCE = "Custom";
    process.env.LLM_BASE_URL = "http://127.0.0.1:" + llmPort;
    process.env.LLM_API_KEY = LLM_TOKEN;
    delete process.env.BIOMNI_CHAT_LLM;
    try {
      const response = await callChatStream({ query: "compute 40+2", conversationId });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type") ?? "", /^text\/event-stream/);
      const frames = parseFrames(await response.text());
      assertTerminalContract(frames, "done");
      const a1Frames = frames.filter((frame) => frame.event === "a1");
      assert.deepEqual(a1Frames.map((frame) => frame.data.type), [
        "thinking", "execute", "observation", "thinking", "solution",
      ]);
      for (const frame of a1Frames) assertA1Frame(frame);
      assert.equal(a1Frames[1].data.code, "print(40+2)");
      assert.equal(a1Frames[4].data.text, "42");
      assert.equal(frames.find((frame) => frame.event === "reply")?.data.reply, "42");
      assert.equal(llmCalls, 2, "one completion per strict-A1 round");
      const exec = worker.requests.find((request) => request.method === "POST" && request.path === "/v1/chat/a1/exec");
      assert.ok(exec, "the route executed the model code on the worker");
      assert.equal(exec?.authorization, "Bearer " + WORKER_TOKEN);
      assert.equal(exec?.json?.code, "print(40+2)");
      assert.equal(exec?.json?.language, "python");
      assert.equal(exec?.json?.sessionId, conversationId);
      const close = worker.requests.find((request) => request.method === "DELETE");
      assert.ok(close, "the turn closes its worker session");
      assert.equal(frames.at(-1)?.data.conversationId, conversationId);
    } finally {
      if (saved.agentProtocol === undefined) delete process.env.BIOMNI_AGENT_PROTOCOL; else process.env.BIOMNI_AGENT_PROTOCOL = saved.agentProtocol;
      if (saved.chatLlm === undefined) delete process.env.BIOMNI_CHAT_LLM; else process.env.BIOMNI_CHAT_LLM = saved.chatLlm;
      if (saved.url === undefined) delete process.env.BIOMNI_A1_CHAT_URL; else process.env.BIOMNI_A1_CHAT_URL = saved.url;
      if (saved.token === undefined) delete process.env.BIOMNI_A1_CHAT_TOKEN; else process.env.BIOMNI_A1_CHAT_TOKEN = saved.token;
      if (saved.model === undefined) delete process.env.LLM_MODEL; else process.env.LLM_MODEL = saved.model;
      if (saved.source === undefined) delete process.env.LLM_SOURCE; else process.env.LLM_SOURCE = saved.source;
      if (saved.base === undefined) delete process.env.LLM_BASE_URL; else process.env.LLM_BASE_URL = saved.base;
      if (saved.key === undefined) delete process.env.LLM_API_KEY; else process.env.LLM_API_KEY = saved.key;
      if (process.env.BIOMNI_CHAT_LLM === undefined) process.env.BIOMNI_CHAT_LLM = "0";
      await worker.close();
      await new Promise<void>((resolve) => llm.close(() => resolve()));
    }
  });
});

describe("sseResponse terminal-frame semantics (shared by every SSE row)", () => {
  it("gives the missing-terminal safety net a stable code/message/retryable envelope", async () => {
    const { sseResponse } = await import("../src/lib/agent/sse-response");
    const response = sseResponse(async (send) => {
      send("reply", { reply: "half" });
    });
    const frames = parseFrames(await response.text());
    assert.deepEqual(frames.map((frame) => frame.event), ["reply", "error"]);
    assert.equal(frames.at(-1)?.data.code, "chat_turn_failed");
    assert.equal(typeof frames.at(-1)?.data.message, "string");
    assert.equal(frames.at(-1)?.data.retryable, true);
  });

  it("never writes a second terminal frame or anything after it", async () => {
    const { sseResponse } = await import("../src/lib/agent/sse-response");
    const response = sseResponse(async (send) => {
      send("done", { conversationId: "c-1" });
      send("error", { code: "late", message: "late" });
      send("reply", { reply: "late" });
    });
    const frames = parseFrames(await response.text());
    assert.deepEqual(frames.map((frame) => frame.event), ["done"]);
  });
});

describe("GET /api/agent-runs/[id]/events — durable replay/resume contract", () => {
  async function seedRun(status: string, eventTypes: string[]): Promise<{ runId: string; userId: string }> {
    const userId = OWNER;
    const run = await prisma.agentRun.create({
      data: {
        id: "run-" + Math.random().toString(36).slice(2, 10),
        userId,
        projectId,
        status,
        engineVersion: "v1",
        idempotencyKey: "ik-" + Math.random().toString(36).slice(2, 10),
        inputHash: "a".repeat(64),
      },
    });
    for (let index = 0; index < eventTypes.length; index += 1) {
      await prisma.agentRunEvent.create({
        data: { runId: run.id, seq: index + 1, type: eventTypes[index], payloadJson: JSON.stringify({ step: index + 1 }) },
      });
    }
    return { runId: run.id, userId };
  }

  function requestEvents(runId: string, init: { token?: string | null; lastEventId?: string; after?: string } = {}): Request {
    const headers = new Headers();
    if (init.token !== null) headers.set("cookie", sessionCookie + "=" + encodeURIComponent(init.token ?? ownerToken));
    if (init.lastEventId !== undefined) headers.set("last-event-id", init.lastEventId);
    const query = init.after !== undefined ? "?after=" + encodeURIComponent(init.after) : "";
    return new Request("http://localhost/api/agent-runs/" + runId + "/events" + query, { headers });
  }

  function durableFrames(text: string): Array<{ id?: string; event?: string; data?: any; comment?: string }> {
    const frames: Array<{ id?: string; event?: string; data?: any; comment?: string }> = [];
    for (const block of text.split("\n\n")) {
      if (!block.trim()) continue;
      if (block.startsWith(":")) { frames.push({ comment: block }); continue; }
      let id: string | undefined;
      let event: string | undefined;
      let data: any;
      for (const line of block.split("\n")) {
        if (line.startsWith("id:")) id = line.slice(3).trim();
        else if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) {
          const raw = line.slice(5).trim();
          try { data = JSON.parse(raw); } catch { data = raw; }
        }
      }
      if (id || event || data !== undefined) frames.push({ id, event, data });
    }
    return frames;
  }

  it("rejects an unauthenticated caller with JSON 401", async () => {
    const { runId } = await seedRun("completed", ["progress"]);
    const response = await agentRunsEventsRoute.GET(requestEvents(runId, { token: null }), { params: Promise.resolve({ id: runId }) });
    assert.equal(response.status, 401);
    assert.match(response.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await response.json(), { error: "unauthenticated" });
  });

  it("returns 404 for a run the caller does not own", async () => {
    const { runId } = await seedRun("completed", ["progress"]);
    const response = await agentRunsEventsRoute.GET(
      requestEvents(runId, { token: otherToken }),
      { params: Promise.resolve({ id: runId }) },
    );
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "run_not_found" });
  });

  it("rejects a malformed resume cursor with 400 before streaming", async () => {
    const { runId } = await seedRun("completed", ["progress"]);
    const response = await agentRunsEventsRoute.GET(
      requestEvents(runId, { after: "not-a-number" }),
      { params: Promise.resolve({ id: runId }) },
    );
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid_cursor" });
  });

  it("resumes strictly after Last-Event-ID without replaying the whole run", async () => {
    const { runId } = await seedRun("completed", ["progress", "progress", "completed"]);
    const response = await agentRunsEventsRoute.GET(
      requestEvents(runId, { lastEventId: "1" }),
      { params: Promise.resolve({ id: runId }) },
    );
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /^text\/event-stream/);
    const frames = durableFrames(await response.text());
    const events = frames.filter((frame) => frame.id !== undefined);
    assert.deepEqual(events.map((frame) => frame.id), ["2", "3"], "only events after the acknowledged seq are sent");
    for (const frame of events) {
      assert.equal(typeof frame.event, "string");
      assert.equal(typeof frame.data, "object", "data line stays one JSON value");
    }
    assert.equal(frames.some((frame) => frame.comment?.startsWith(":")), false, "no keepalive needed for a short terminal run");
  });

  it("streams the full run from seq 1 when no cursor is sent", async () => {
    const { runId } = await seedRun("completed", ["progress", "progress"]);
    const response = await agentRunsEventsRoute.GET(requestEvents(runId), { params: Promise.resolve({ id: runId }) });
    const frames = durableFrames(await response.text());
    assert.deepEqual(frames.filter((frame) => frame.id !== undefined).map((frame) => frame.id), ["1", "2"]);
  });
});

describe("agent channel routes labelled api.sse.* are JSON endpoints, not SSE", () => {
  const AGENT_AUTH = "Bearer " + (process.env.BIOMNI_AGENT_TOKEN as string);

  async function expectJson(response: Response): Promise<any> {
    assert.match(response.headers.get("content-type") ?? "", /application\/json/);
    assert.doesNotMatch(response.headers.get("content-type") ?? "", /text\/event-stream/);
    return response.json();
  }

  function claimRequest(init: { authorization?: string; body?: unknown } = {}): Request {
    return new Request("http://localhost/api/agents/claim", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: init.authorization ?? AGENT_AUTH },
      body: JSON.stringify(init.body ?? {}),
    });
  }

  it("POST /api/agents/claim returns the documented JSON claim payload", async () => {
    const response = await claimRoute.POST(claimRequest({ body: { agentId: "agent-contract", capabilities: ["bulk-rnaseq-fastq-v1"] } }));
    assert.equal(response.status, 200);
    const body = await expectJson(response);
    assert.equal(body.agentId, "agent-contract");
    assert.ok(Array.isArray(body.jobs));
    assert.ok(Array.isArray(body.cancel));
  });

  it("POST /api/agents/claim rejects a bad bearer with 401", async () => {
    const response = await claimRoute.POST(claimRequest({ authorization: "Bearer wrong", body: {} }));
    assert.equal(response.status, 401);
    assert.deepEqual(await expectJson(response), { error: "agent authentication failed" });
  });

  it("POST /api/agents/claim reports an unconfigured channel with 503", async () => {
    const saved = process.env.BIOMNI_AGENT_TOKEN;
    delete process.env.BIOMNI_AGENT_TOKEN;
    try {
      const response = await claimRoute.POST(claimRequest({ body: { agentId: "agent-contract" } }));
      assert.equal(response.status, 503);
      assert.deepEqual(await expectJson(response), { error: "agent channel is not configured" });
    } finally {
      process.env.BIOMNI_AGENT_TOKEN = saved;
    }
  });

  it("POST /api/agents/jobs/[id]/status validates auth and claim before touching a job", async () => {
    const badAuth = await statusRoute.POST(
      new Request("http://localhost/api/agents/jobs/nope/status", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer wrong" },
        body: JSON.stringify({ agentId: "agent-contract", leaseToken: "lease", status: "running" }),
      }),
      { params: Promise.resolve({ id: "nope" }) },
    );
    assert.equal(badAuth.status, 401);
    await expectJson(badAuth);
    const noLease = await statusRoute.POST(
      new Request("http://localhost/api/agents/jobs/nope/status", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: AGENT_AUTH },
        body: JSON.stringify({ agentId: "agent-contract" }),
      }),
      { params: Promise.resolve({ id: "nope" }) },
    );
    assert.equal(noLease.status, 403);
    assert.deepEqual(await expectJson(noLease), { error: "invalid agent claim" });
    const missing = await statusRoute.POST(
      new Request("http://localhost/api/agents/jobs/nope/status", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: AGENT_AUTH },
        body: JSON.stringify({ agentId: "agent-contract", leaseToken: "lease", status: "running" }),
      }),
      { params: Promise.resolve({ id: "nope" }) },
    );
    assert.equal(missing.status, 404);
    assert.deepEqual(await expectJson(missing), { error: "job not found" });
  });

  it("POST /api/agents/jobs/[id]/upload validates auth and claim before touching a job", async () => {
    const noClaim = await uploadRoute.POST(
      new Request("http://localhost/api/agents/jobs/nope/upload", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: AGENT_AUTH },
        body: JSON.stringify({ agentId: "agent-contract" }),
      }),
      { params: Promise.resolve({ id: "nope" }) },
    );
    assert.equal(noClaim.status, 403);
    assert.deepEqual(await expectJson(noClaim), { error: "invalid agent claim" });
    const missing = await uploadRoute.POST(
      new Request("http://localhost/api/agents/jobs/nope/upload", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: AGENT_AUTH },
        body: JSON.stringify({ agentId: "agent-contract", leaseToken: "lease" }),
      }),
      { params: Promise.resolve({ id: "nope" }) },
    );
    assert.equal(missing.status, 409);
    assert.deepEqual(await expectJson(missing), { error: "job claim expired or not found" });
  });
});

/**
 * The twelve W5 SSE rows: seven chat frames (including the strict-A1 `a1`
 * frame the original manifest generator missed), the durable agent-run frame,
 * and four agent-channel audit-event names the generator over-matched as SSE.
 * The last four are deliberately pinned as JSON routes, so this list also
 * records the contract correction.
 */
const W5_SSE_IDS = [
  "api.sse.agent-runs.events",
  "api.sse.api-agents-claim.claim",
  "api.sse.api-agents-jobs-id-status.error",
  "api.sse.api-agents-jobs-id-status.status",
  "api.sse.api-agents-jobs-id-upload.upload",
  "api.sse.api-chat-stream.a1",
  "api.sse.api-chat-stream.cards",
  "api.sse.api-chat-stream.done",
  "api.sse.api-chat-stream.error",
  "api.sse.api-chat-stream.reply",
  "api.sse.api-chat-stream.stage",
  "api.sse.api-chat-stream.thinking",
] as const;

const CHAT_FRAMES = ["stage", "thinking", "a1", "reply", "cards", "done", "error"] as const;

const AGENT_AUDIT_ROWS = [
  ["claim", "src/app/api/agents/claim/route.ts"],
  ["status", "src/app/api/agents/jobs/[id]/status/route.ts"],
  ["error", "src/app/api/agents/jobs/[id]/status/route.ts"],
  ["upload", "src/app/api/agents/jobs/[id]/upload/route.ts"],
] as const;

describe("W5 SSE manifest and frame-vocabulary contract", () => {
  it("records exactly twelve SSE rows as full with this suite as their evidence", () => {
    const manifest = JSON.parse(readFileSync("docs/biomni-parity/MANIFEST-20261105.json", "utf8")) as {
      rows: { id: string; domain: string; status: string; test: string; notes: string }[];
    };
    const rows = manifest.rows.filter((row) => row.domain === "api.sse");
    assert.deepEqual(rows.map((row) => row.id).sort(), [...W5_SSE_IDS].sort());
    for (const row of rows) {
      assert.equal(row.status, "full", row.id + " must be closed");
      assert.equal(row.test, "tests/api-sse-contract.test.ts", row.id + " must point at this suite");
    }
  });

  it("emits every chat frame name from the stream route", () => {
    const source = readFileSync("src/app/api/chat/stream/route.ts", "utf8");
    for (const frame of CHAT_FRAMES) {
      assert.match(source, new RegExp('send\\("' + frame + '"'), "stream route never sends " + frame);
    }
  });

  it("classifies the four agent-channel rows as JSON audit events, not SSE frames", () => {
    for (const [name, file] of AGENT_AUDIT_ROWS) {
      const source = readFileSync(file, "utf8");
      assert.doesNotMatch(source, /text\/event-stream/, file + " is an SSE producer");
      assert.match(source, new RegExp('event: "' + name + '"'), file + " does not log the " + name + " audit event");
    }
    const manifest = JSON.parse(readFileSync("docs/biomni-parity/MANIFEST-20261105.json", "utf8")) as {
      rows: { id: string; notes: string }[];
    };
    for (const id of W5_SSE_IDS.filter((id) => id.includes("api-agents"))) {
      const row = manifest.rows.find((entry) => entry.id === id);
      assert.ok(row, id + " missing from the manifest");
      assert.match(row.notes, /JSON audit event, not an SSE frame/, id + " must record the correction");
    }
  });
});
