/**
 * Task-8 contract: every assistant message exposes its real trace.
 *
 * Covers:
 *   - the normalized traceEvents builder (no invented rows, bounded, legacy
 *     thinking/a1Events untouched); plan/citation rows derived from real cards;
 *   - native tool-calling capture: provider tool id/name/arguments + the actual
 *     tool output become tool_call/tool_result trace rows;
 *   - persistence: a real deterministic chat turn stores traceVersion/traceEvents;
 *   - API parity: GET /api/chat?conversationId= and GET /api/conversations/[id]
 *     return the same trace for the same thread (legacy rows -> traceEvents []);
 *   - auth/ownership: 401 unauth, 404 foreign conversation.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";
import {
  buildAssistantTrace,
  normalizeTraceEvents,
  traceEventsFromPayload,
  REPLAY_TRACE_TYPES,
} from "../src/lib/agent/chat-trace";
import { replayTurnFrames } from "../src/lib/agent/chat-turn-frames";

const directory = mkdtempSync(join(tmpdir(), "conversation-trace-"));
const dbFile = join(directory, "trace.db");
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");
process.env.SESSION_SECRET = "conversation-trace-fixture";
process.env.BIOGENIUS_CHAT_LLM = "0";
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.HPC_ADAPTER = "mock";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const OWNER = "u-trace-owner";
const OTHER = "u-trace-other";

let prisma: PrismaClient;
let chatRoute: typeof import("../src/app/api/chat/route");
let conversationsRoute: typeof import("../src/app/api/conversations/[id]/route");
let ownerToken = "";
let otherToken = "";
let conversationId = "";

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  prisma = new PrismaClient();
  for (const [id, phone] of [[OWNER, "13900007001"], [OTHER, "13900007002"]] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "trace", phone, wallet: { create: { availableFen: 50_000, frozenFen: 0 } } },
    });
  }
  const project = await prisma.project.create({ data: { userId: OWNER, name: "trace" } });
  conversationId = (await prisma.conversation.create({
    data: { userId: OWNER, projectId: project.id, title: "trace" },
  })).id;
  chatRoute = await import("../src/app/api/chat/route");
  conversationsRoute = await import("../src/app/api/conversations/[id]/route");
  const auth = await import("../src/lib/auth");
  ownerToken = await auth.createUserSession(OWNER);
  otherToken = await auth.createUserSession(OTHER);
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* temp dir is reclaimed by the OS */
  }
});

function request(url: string, token: string | null): Request {
  const headers = new Headers();
  if (token) {
    headers.set("x-auth-token", token);
    headers.set("x-user-id", token === ownerToken ? OWNER : OTHER);
  }
  return new Request("http://localhost" + url, { headers });
}

async function getChat(id: string, token = ownerToken): Promise<any> {
  const response = await chatRoute.GET(request("/api/chat?conversationId=" + encodeURIComponent(id), token));
  assert.equal(response.status, 200);
  return response.json();
}

async function getConversation(id: string, token = ownerToken): Promise<Response> {
  return conversationsRoute.GET(request("/api/conversations/" + encodeURIComponent(id), token), {
    params: Promise.resolve({ id }),
  });
}

async function seedRuntimeDeletionFixture(input: {
  jobStatus: string;
  runStatus: string;
  settled?: boolean;
  wrongBinding?: boolean;
  foreignRun?: boolean;
  frozenFen?: number;
  danglingRun?: boolean;
  activeLease?: boolean;
}) {
  const project = await prisma.project.create({ data: { userId: OWNER, name: "delete fixture" } });
  const conv = await prisma.conversation.create({
    data: { userId: OWNER, projectId: project.id, title: "delete fixture" },
  });
  await prisma.message.create({ data: { conversationId: conv.id, role: "user", content: "fixture" } });
  const plan = await prisma.analysisPlan.create({
    data: { userId: OWNER, projectId: project.id, conversationId: conv.id, pipelineId: "fixture", status: "confirmed" },
  });
  const run = await prisma.agentRun.create({
    data: {
      userId: input.foreignRun ? OTHER : OWNER, projectId: project.id, conversationId: conv.id, planId: plan.id,
      status: input.runStatus, engineVersion: "fixture", idempotencyKey: conv.id, inputHash: "fixture",
      endedAt: input.runStatus === "execution_unknown" ? null : new Date(),
      billingSettledAt: input.settled === false ? null : new Date(),
    },
  });
  const job = await prisma.job.create({
    data: {
      userId: OWNER, projectId: project.id, planId: plan.id, pipelineId: "fixture",
      adapter: "agent-runtime", externalId: `agent-runtime:${input.wrongBinding ? "foreign" : run.id}`,
      status: input.jobStatus, cpus: 1, memMb: 512, timeSec: 30,
      workerLeaseToken: input.activeLease ? "fixture-lease" : null,
      workerLeaseUntil: input.activeLease ? new Date(Date.now() + 60_000) : null,
      bill: { create: { userId: OWNER, estimateFen: 0, frozenFen: input.frozenFen ?? 0, billingAuthority: "usage",
                        status: input.settled === false ? "running" : "settled" } },
      executionLedger: { create: { phase: "fixture", status: "recorded" } },
    },
    include: { bill: true, executionLedger: true },
  });
  await prisma.agentRun.update({ where: { id: run.id }, data: { billingJobId: job.id } });
  if (input.danglingRun) {
    await prisma.agentRun.create({ data: {
      userId: OWNER, projectId: project.id, conversationId: conv.id, planId: plan.id,
      status: "failed", engineVersion: "fixture", idempotencyKey: conv.id + "-dangling", inputHash: "fixture",
      endedAt: new Date(),
    } });
  }
  return { conv, plan, run, job };
}

async function deleteConversation(id: string, token = ownerToken): Promise<Response> {
  const req = request("/api/conversations/" + encodeURIComponent(id), token);
  return conversationsRoute.DELETE(new Request(req, { method: "DELETE" }), { params: Promise.resolve({ id }) });
}

describe("sidebar conversation deletion with agent runtime accounting", () => {
  it("removes the four settled terminal cases and retains accounting without a sidebar orphan", async () => {
    const { listWorkbenchTasks } = await import("../src/lib/workbench/tasks");
    for (const [jobStatus, runStatus] of [
      ["queued", "failed"], ["queued", "failed"], ["running", "failed"], ["running", "completed"],
    ]) {
      const { conv, plan, run, job } = await seedRuntimeDeletionFixture({ jobStatus, runStatus });
      assert.ok((await listWorkbenchTasks(OWNER)).some((item) => item.id === conv.id && !item.done));
      const response = await deleteConversation(conv.id);
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal(await prisma.conversation.findUnique({ where: { id: conv.id } }), null);
      assert.equal(await prisma.message.count({ where: { conversationId: conv.id } }), 0);
      assert.equal((await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } })).conversationId, conv.id);
      assert.equal((await prisma.agentRun.findUniqueOrThrow({ where: { id: run.id } })).billingJobId, job.id);
      const retained = await prisma.job.findUniqueOrThrow({ where: { id: job.id }, include: { bill: true, executionLedger: true } });
      assert.equal(retained.status, runStatus);
      assert.equal(retained.endedAt?.getTime(), run.endedAt?.getTime());
      assert.deepEqual(retained.bill, job.bill);
      assert.deepEqual(retained.executionLedger, job.executionLedger);
      assert.ok(!(await listWorkbenchTasks(OWNER)).some((item) => item.id === conv.id || item.planId === plan.id));
    }
  });

  it("guards standalone active runs before either legacy deletion path", async () => {
    const project = await prisma.project.create({ data: { userId: OWNER, name: "standalone run" } });
    for (const binding of ["conversation", "conversation-plan", "orphan-plan"]) {
      const conv = binding === "orphan-plan" ? null : await prisma.conversation.create({
        data: { userId: OWNER, projectId: project.id, title: binding },
      });
      const plan = binding === "conversation" ? null : await prisma.analysisPlan.create({
        data: { userId: OWNER, projectId: project.id, conversationId: conv?.id, pipelineId: "fixture" },
      });
      const run = await prisma.agentRun.create({ data: {
        userId: OWNER, projectId: project.id, conversationId: plan ? null : conv?.id, planId: plan?.id,
        status: "execution_unknown", engineVersion: "fixture", idempotencyKey: binding, inputHash: "fixture",
      } });
      const response = await deleteConversation(conv?.id ?? `plan:${plan!.id}`);
      assert.equal(response.status, 409);
      assert.match((await response.json()).error, /执行结果待确认/);
      if (conv) assert.equal(await prisma.conversation.count({ where: { id: conv.id } }), 1);
      if (plan) assert.equal(await prisma.analysisPlan.count({ where: { id: plan.id } }), 1);
      assert.equal(await prisma.agentRun.count({ where: { id: run.id, billingJobId: null } }), 1);
    }
  });

  it("still deletes an ordinary blank thread and an orphan draft plan", async () => {
    const project = await prisma.project.create({ data: { userId: OWNER, name: "legacy deletion" } });
    const conv = await prisma.conversation.create({ data: { userId: OWNER, projectId: project.id, title: "blank" } });
    const plan = await prisma.analysisPlan.create({
      data: { userId: OWNER, projectId: project.id, pipelineId: "fixture" },
    });
    assert.deepEqual(await (await deleteConversation(conv.id)).json(), { ok: true, deletedPlans: 0 });
    assert.deepEqual(await (await deleteConversation(`plan:${plan.id}`)).json(), { ok: true, deletedPlans: 1 });
    assert.equal(await prisma.conversation.count({ where: { id: conv.id } }), 0);
    assert.equal(await prisma.analysisPlan.count({ where: { id: plan.id } }), 0);
  });

  it("keeps unknown, unsettled, mismatched, and actively leased tasks intact", async () => {
    for (const input of [
      { jobStatus: "running", runStatus: "execution_unknown", settled: false },
      { jobStatus: "running", runStatus: "failed", settled: false },
      { jobStatus: "queued", runStatus: "completed", wrongBinding: true },
      { jobStatus: "queued", runStatus: "completed", foreignRun: true },
      { jobStatus: "queued", runStatus: "completed", frozenFen: 42 },
      { jobStatus: "queued", runStatus: "completed", danglingRun: true },
      { jobStatus: "running", runStatus: "completed", activeLease: true },
    ]) {
      const { conv, job } = await seedRuntimeDeletionFixture(input);
      assert.equal((await deleteConversation(conv.id, otherToken)).status, 404);
      const response = await deleteConversation(conv.id);
      assert.equal(response.status, 409);
      if (input.runStatus === "failed") assert.match((await response.json()).error, /待结算/);
      assert.equal(await prisma.conversation.count({ where: { id: conv.id } }), 1);
      assert.equal((await prisma.job.findUniqueOrThrow({ where: { id: job.id } })).status, input.jobStatus);
      assert.deepEqual(await prisma.taskBill.findUnique({ where: { jobId: job.id } }), job.bill);
    }
  });
});

describe("traceEvents contract", () => {
  it("builds plan/citation rows from real cards and ends with the real answer", () => {
    const trace = buildAssistantTrace({
      events: [{ type: "thinking", round: 0, text: "inspect", source: "reasoning" }],
      cards: [
        { kind: "plan", plan: { id: "p-1", name: "DESeq2 plan", status: "draft", steps: ["qc", "de"] } },
        { kind: "citations", docs: [{ id: "d-1", title: "paper", snippet: "s" }, { id: "d-2", title: "paper2", snippet: "s" }] },
      ],
      reply: "final answer",
      round: 1,
    });
    assert.deepEqual(trace.map((event) => event.type), ["thinking", "plan", "citation_sources", "answer"]);
    const plan = trace[1];
    assert.equal(plan.type, "plan");
    if (plan.type === "plan") {
      assert.equal(plan.status, "draft");
      assert.equal(plan.sourceStatus, "draft");
      assert.deepEqual(plan.steps, [{ label: "qc" }, { label: "de" }]);
    }
    const citations = trace[2];
    if (citations.type === "citation_sources") {
      assert.equal(citations.count, 2);
      assert.deepEqual(citations.items?.map((item) => item.title), ["paper", "paper2"]);
    }
    const answer = trace.at(-1);
    assert.equal(answer?.type, "answer");
    if (answer?.type === "answer") assert.equal(answer.text, "final answer");
  });

  it("drops malformed entries instead of inventing fields", () => {
    const trace = normalizeTraceEvents([
      null,
      { type: "tool_call", round: 0 }, // no name
      { type: "tool_result", round: 0, id: "call-1", name: "read", text: "ok" },
      { type: "unknown_type", round: 0 },
      { type: "thinking", round: 2, text: "note" },
    ]);
    assert.deepEqual(trace.map((event) => event.type), ["tool_result", "thinking"]);
  });

  it("legacy payloads without traceEvents parse to [] (no invented timeline)", () => {
    assert.deepEqual(traceEventsFromPayload(JSON.stringify({ cards: [], thinking: [{ round: 0, text: "x" }] })), []);
    assert.deepEqual(traceEventsFromPayload("not-json"), []);
    assert.deepEqual(traceEventsFromPayload(null), []);
  });

  it("replays native tool rows as trace frames but not the a1/thinking duplicates", () => {
    const frames = replayTurnFrames({
      reply: "done",
      cards: [],
      thinking: [{ round: 0, text: "note" }],
      traceEvents: [
        { type: "thinking", round: 0, text: "note" },
        { type: "tool_call", round: 0, id: "call-1", name: "read", args: { path: "x" }, status: "running" },
        { type: "tool_result", round: 0, id: "call-1", name: "read", text: "ok" },
      ],
    }, { conversationId: "c-1", replayed: true });
    assert.deepEqual(frames.map((frame) => frame.event), ["thinking", "trace", "trace", "reply", "cards", "done"]);
    assert.ok(frames.filter((frame) => frame.event === "trace").every((frame) => REPLAY_TRACE_TYPES.has((frame.data as { type: string }).type)));
  });
});

describe("native tool-calling capture", () => {
  it("records the provider tool id/name/arguments and the real tool output", async () => {
    const { runScientificDialogue } = await import("../src/lib/agent/scientific-dialogue");
    const { dataToolSchemas } = await import("../src/lib/agent/data-tools");
    const toolName = dataToolSchemas()[0]?.function.name;
    assert.ok(toolName, "a real data tool schema exists");
    let calls = 0;
    const server: Server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        calls += 1;
        const payload = calls === 1
          ? {
              choices: [{
                message: {
                  role: "assistant",
                  content: "I will inspect the project data first.",
                  tool_calls: [{ id: "call_1", type: "function", function: { name: toolName, arguments: JSON.stringify({ limit: 2 }) } }],
                },
              }],
              usage: { total_tokens: 12 },
            }
          : {
              choices: [{ message: { role: "assistant", content: "The answer is 42." } }],
              usage: { total_tokens: 7 },
            };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;
    const trace: any[] = [];
    const thinking: any[] = [];
    try {
      const result = await runScientificDialogue({
        query: "inspect then answer",
        history: [],
        context: {},
        runTool: async () => JSON.stringify({ ok: true, rows: 2 }),
        config: {
          provider: "openai-compatible",
          model: "fixture-model",
          source: "Custom",
          temperature: 0,
          baseUrl: "http://127.0.0.1:" + port,
          apiKey: "fixture-key",
          timeoutMs: 20_000,
        },
        onThinking: (step) => thinking.push(step),
        onTrace: (event) => trace.push(event),
      });
      assert.equal(result.reply, "The answer is 42.");
      assert.equal(thinking.length, 1, "the model's visible planning note is kept");
      assert.deepEqual(trace.map((event) => event.type), ["tool_call", "tool_result"]);
      assert.equal(trace[0].id, "call_1");
      assert.equal(trace[0].name, toolName);
      assert.deepEqual(trace[0].args, { limit: 2 });
      assert.equal(trace[1].id, "call_1");
      assert.equal(trace[1].name, toolName);
      assert.match(trace[1].text, /"ok":true/);
      assert.equal(trace[1].isError, undefined);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("persisted turn + API parity", () => {
  it("stores traceVersion/traceEvents for a real deterministic turn and serves it from both routes", async () => {
    const response = await chatRoute.POST(new Request("http://localhost/api/chat", {
      method: "POST",
      headers: new Headers({ "content-type": "application/json", "x-auth-token": ownerToken, "x-user-id": OWNER }),
      body: JSON.stringify({ query: "FDR 是什么？", conversationId }),
    }));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.conversationId, conversationId);
    assert.ok(Array.isArray(body.traceEvents));
    assert.ok(body.traceEvents.some((event: { type: string }) => event.type === "answer"));

    const stored = await prisma.message.findFirstOrThrow({
      where: { conversationId, role: "assistant" },
      orderBy: { createdAt: "desc" },
    });
    const payload = JSON.parse(stored.payload);
    assert.equal(payload.traceVersion, 1);
    assert.ok(Array.isArray(payload.traceEvents) && payload.traceEvents.length > 0);
    assert.ok(payload.traceEvents.some((event: { type: string }) => event.type === "answer"));

    const chat = await getChat(conversationId);
    const assistant = chat.messages.filter((message: { role: string }) => message.role === "assistant").at(-1);
    assert.deepEqual(assistant.traceEvents, payload.traceEvents);
    assert.ok(Array.isArray(assistant.thinking));
    assert.ok(Array.isArray(assistant.a1Events));

    const conversationResponse = await getConversation(conversationId);
    assert.equal(conversationResponse.status, 200);
    const conversation = await conversationResponse.json();
    assert.equal(conversation.conversationExists, true);
    assert.equal(conversation.conversation.id, conversationId);
    assert.deepEqual(conversation.messages, chat.messages, "both routes expose the same persisted transcript");
  });

  it("returns traceEvents [] for legacy rows while keeping the old thinking/a1 fields", async () => {
    const legacyConversation = await prisma.conversation.create({ data: { userId: OWNER, projectId: null, title: "legacy" } });
    await prisma.message.create({
      data: {
        conversationId: legacyConversation.id,
        role: "assistant",
        content: "old answer",
        payload: JSON.stringify({ cards: [{ kind: "notice", tone: "info", text: "n" }], thinking: [{ round: 0, text: "note" }], a1Events: [{ type: "solution", round: 0, text: "42" }] }),
      },
    });
    const chat = await getChat(legacyConversation.id);
    const assistant = chat.messages.find((message: { role: string }) => message.role === "assistant");
    assert.deepEqual(assistant.traceEvents, []);
    assert.equal(assistant.thinking.length, 1);
    assert.equal(assistant.a1Events.length, 1);
    const conversation = await (await getConversation(legacyConversation.id)).json();
    assert.deepEqual(conversation.messages, chat.messages);
  });

  it("rejects unauthenticated reads and hides another user's conversation", async () => {
    const unauth = await chatRoute.GET(request("/api/chat?conversationId=" + conversationId, null));
    assert.equal(unauth.status, 401);
    const missing = await getConversation(conversationId, otherToken);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: "conversation_not_found" });
    const foreignChat = await chatRoute.GET(request("/api/chat?conversationId=" + conversationId, otherToken));
    assert.equal(foreignChat.status, 200);
    const foreignBody = await foreignChat.json();
    assert.equal(foreignBody.conversationExists, false);
    assert.deepEqual(foreignBody.messages, []);
  });
});
