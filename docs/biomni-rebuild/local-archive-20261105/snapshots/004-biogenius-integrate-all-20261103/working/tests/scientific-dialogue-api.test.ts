import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ClarificationCard } from "../src/lib/agent/clarification-contract";

const realFetch = globalThis.fetch;
const owner = "scientific-model-owner";
let root: string, token: string;
let requests: Record<string, unknown>[] = [];
let replies: object[] = [];
before(async () => {
  root = await mkdtemp(join(tmpdir(), "scientific-dialogue-"));
  const db = join(root, "test.db");
  await writeFile(db, "");
  process.env.DATABASE_URL = `file:${db.replace(/\\/g, "/")}`;
  for (const key of Object.keys(process.env)) if (/^(BIOMNI_|LLM_|DEEPSEEK_|ANTHROPIC_|OPENAI_)/.test(key)) delete process.env[key];
  Object.assign(process.env, { BIOGENIUS_CHAT_LLM: "1", BIOMNI_SOURCE: "Custom", BIOMNI_LLM: "synthetic-model", BIOMNI_CUSTOM_BASE_URL: "https://model.invalid/v1", BIOMNI_CUSTOM_API_KEY: "synthetic-key" });
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { stdio: "pipe", timeout: 60000 });
  const { prisma } = await import("../src/lib/db");
  await prisma.user.create({ data: { id: owner, nickname: owner, orgName: "test", phone: "13900009992", wallet: { create: { availableFen: 50000 } } } });
  await prisma.project.create({ data: { userId: owner, name: "Research" } });
  token = await (await import("../src/lib/auth")).createUserSession(owner);
  globalThis.fetch = (async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    const reply = replies.shift();
    assert.ok(reply, "unexpected extra model request");
    return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", ...reply } }], usage: { total_tokens: 20 } }));
  }) as typeof fetch;
});
after(async () => {
  globalThis.fetch = realFetch;
  await (await import("../src/lib/db")).prisma.$disconnect();
  if (root) await rm(root, { recursive: true, force: true });
});

function modelReplies(...messages: object[]) { requests = []; replies = messages; }
const toolCall = (name: string, value: unknown) => ({ id: "call-scientific", type: "function", function: { name, arguments: JSON.stringify(value) } });
const form = (id: string) => ({ title: "Clarify the design", description: "Please confirm the relevant design details.", questions: [
  { id, title: "Which biological covariates should the model include?", type: "single", required: true, allowCustomAnswer: true,
    options: [{ id: "paired_age", label: "Paired design adjusted for age", description: "Use donor pairing and include age in the design." }, { id: "custom", label: "I will specify the design" }] },
] });

async function chat(body: object) {
  const { POST } = await import("../src/app/api/chat/route");
  const response = await POST(new Request("http://localhost/api/chat", { method: "POST", headers: { "Content-Type": "application/json", "x-user-id": owner, "x-auth-token": token }, body: JSON.stringify(body) }));
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}

it("uses one model-owned dynamic dialogue across scientific domains rather than the finite classifier", async () => {
  const queries = [
    "RNA-seq differential expression and volcano plot", "Single-cell trajectory and cell annotation", "ATAC-seq differential accessibility",
    "DNA methylation and matched tumor-normal design", "Proteomics GO enrichment", "Spatial transcriptomics and immune niches",
    "Paired tumor-normal WGS variant calling", "Build a prognosis model with held-out validation", "Reproduce the methods of an uploaded paper",
    "Find a public GEO dataset for ceRNA analysis", "Plan a protein structure and docking study", "What is a false discovery rate?",
  ];
  for (let i = 0; i < queries.length; i++) {
    modelReplies({ content: `Contextual model question ${i}`, tool_calls: [toolCall("ask_clarification", form(`custom_design_${i}`))] });
    const result = await chat({ query: queries[i] });
    assert.equal(requests.length, 1, queries[i]);
    assert.equal(result.decision.family, "research");
    assert.equal(result.cards.find((c: { kind: string }) => c.kind === "clarification").questions[0].id, `custom_design_${i}`);
    assert.equal(result.reply, `Contextual model question ${i}`, "legacy templates/retrieval must not overwrite model output");
  }
});

it("stores arbitrary option meanings, preserves them in A1 proposals, and replays without another model call", async () => {
  modelReplies({ tool_calls: [toolCall("ask_clarification", form("protein_design"))] });
  const first = await chat({ query: "Plan a paired proteomics differential abundance study" });
  const card = first.cards.find((c: { kind: string }) => c.kind === "clarification") as ClarificationCard;
  const submission = { cardId: card.id, submissionId: "design-1", answers: [{ questionId: "protein_design", optionIds: ["paired_age"], text: "批准" }] };
  modelReplies({ tool_calls: [toolCall("propose_official_biomni_research", { goal: "Paired proteomics adjusted for age; input acquisition remains a prerequisite; deliver differential abundance and QC." })] }, { content: "The draft is ready to review." });
  const result = await chat({ conversationId: first.conversationId, clarification: submission });
  assert.equal(result.decision.action, "propose");
  assert.equal(requests.length, 2, "one tool invocation round and one model summary");
  assert.match(JSON.stringify(requests[0].messages), /Paired design adjusted for age/);
  const planCard = result.cards.find((c: { kind: string }) => c.kind === "plan");
  assert.ok(planCard, JSON.stringify(result));
  const { prisma } = await import("../src/lib/db");
  const plan = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: planCard.plan.id } });
  const params = JSON.parse(plan.paramsJson);
  assert.equal(plan.status, "locked", "Biomni flow internally pins the plan; execution still requires real admission");
  assert.equal(params.taskWorkflow, "biomni");
  assert.equal(result.cards.find((c: { kind: string }) => c.kind === "task").task.status, "blocked", "missing execution gates are real blocked state");
  assert.equal(params.execution, "a1");
  assert.match(params.goal, /Paired design adjusted for age/);
  assert.match(params.goal, /donor pairing/);
  assert.match(params.goal, /Plan a paired proteomics/);
  assert.equal((await prisma.userWallet.findUniqueOrThrow({ where: { userId: owner } })).frozenFen, 0);
  const count = await prisma.analysisPlan.count();
  const replay = await chat({ conversationId: first.conversationId, clarification: submission });
  assert.equal(replay.replayed, true);
  assert.equal(requests.length, 2);
  assert.equal(await prisma.analysisPlan.count(), count);
});

it("does not run the legacy workflow fallback on missing model configuration", async () => {
  const key = process.env.BIOMNI_CUSTOM_API_KEY;
  delete process.env.BIOMNI_CUSTOM_API_KEY;
  try {
    modelReplies();
    const result = await chat({ query: "Run single-cell RNA-seq and make a UMAP" });
    assert.equal(requests.length, 0);
    assert.match(result.reply, /model is temporarily unavailable/);
    assert.ok(result.cards.every((c: { kind: string }) => c.kind === "notice"));
  } finally { process.env.BIOMNI_CUSTOM_API_KEY = key; }
});

it("keeps HTTP/SSE on the same universal model path", async () => {
  modelReplies({ content: "A conceptual explanation in the requested language." });
  const { POST } = await import("../src/app/api/chat/stream/route");
  const response = await POST(new Request("http://localhost/api/chat/stream", { method: "POST", headers: { "Content-Type": "application/json", "x-user-id": owner, "x-auth-token": token }, body: JSON.stringify({ query: "Explain differential accessibility" }) }));
  const stream = await response.text();
  assert.equal(response.status, 200);
  assert.match(stream, /A conceptual explanation in the requested language/);
  assert.equal(requests.length, 1);
});


it("reserves a normal turn before model work and replays the same task after a lost response", async () => {
  const body = { query: "Run a paired airway edgeR analysis", clientTurnId: "biomni-retry-00000001" };
  modelReplies({ tool_calls: [toolCall("propose_official_biomni_research", { goal: body.query })] }, { content: "Task submitted." });
  const first = await chat(body);
  const { prisma } = await import("../src/lib/db");
  const plans = await prisma.analysisPlan.count();
  const conversations = await prisma.conversation.count();
  assert.ok(first.cards.some((c: { kind: string }) => c.kind === "task"));
  const replay = await chat(body);
  assert.equal(replay.conversationId, first.conversationId);
  assert.deepEqual(replay.cards, first.cards);
  assert.equal(requests.length, 2);
  assert.equal(await prisma.analysisPlan.count(), plans);
  assert.equal(await prisma.conversation.count(), conversations);
  const { POST } = await import("../src/app/api/chat/route");
  const conflict = await POST(new Request("http://localhost/api/chat", { method: "POST", headers: { "Content-Type": "application/json", "x-user-id": owner, "x-auth-token": token }, body: JSON.stringify({ ...body, planMode: true }) }));
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, "chat_turn_conflict");
});

it("plan mode saves a task without freezing or starting compute", async () => {
  modelReplies({ tool_calls: [toolCall("propose_official_biomni_research", { goal: "Plan an airway paired analysis" })] }, { content: "Task planned." });
  const result = await chat({ query: "Plan an airway paired analysis", clientTurnId: "biomni-plan-00000001", planMode: true });
  const task = result.cards.find((c: { kind: string }) => c.kind === "task").task;
  assert.equal(task.status, "needs_review");
  assert.equal(task.runId, undefined);
  const { prisma } = await import("../src/lib/db");
  assert.equal(await prisma.agentRun.count({ where: { planId: task.planId } }), 0);
  assert.equal((await prisma.userWallet.findUniqueOrThrow({ where: { userId: owner } })).frozenFen, 0);
});

it("concurrent identical first submissions create only one conversation and one model turn", async () => {
  modelReplies({ content: "A scientific explanation." });
  const { POST } = await import("../src/app/api/chat/route");
  const { prisma } = await import("../src/lib/db");
  const count = await prisma.conversation.count();
  const send = () => POST(new Request("http://localhost/api/chat", { method: "POST", headers: { "Content-Type": "application/json", "x-user-id": owner, "x-auth-token": token }, body: JSON.stringify({ query: "Explain airway pairing", clientTurnId: "biomni-concurrent-0001" }) }));
  const responses = await Promise.all([send(), send()]);
  assert.ok(responses.some(r => r.status === 200));
  assert.ok(responses.every(r => r.status === 200 || r.status === 409));
  assert.equal(requests.length, 1);
  assert.equal(await prisma.conversation.count(), count + 1);
});
