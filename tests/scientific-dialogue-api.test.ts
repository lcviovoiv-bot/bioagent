import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ClarificationCard } from "../src/lib/agent/clarification-contract";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";
import type { FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { fundingEpochDigest } from "../src/lib/agent/runtime/runtime-funding-origin";
import { assertNoPlanLayer } from "./support/plan-layer";

const realFetch = globalThis.fetch;
const owner = "scientific-model-owner";
// A drafted proposal freezes credits before the card is returned, so the funding
// origin must resolve. The gate and verifier apply to this fixture database only.
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
const verifier: FundingEpochVerifier = async claim => ({
  authorized: true, epochId: claim.epochId, protocol: claim.protocol,
  authority: claim.authority, scopeJson: claim.scopeJson, evidenceDigest: claim.evidenceDigest,
});
let root: string, token: string;
let requests: Record<string, unknown>[] = [];
let replies: object[] = [];
before(async () => {
  root = await mkdtemp(join(tmpdir(), "scientific-dialogue-"));
  const db = join(root, "test.db");
  await writeFile(db, "");
  process.env.DATABASE_URL = `file:${db.replace(/\\/g, "/")}`;
  for (const key of Object.keys(process.env)) if (/^(BIOMNI_|LLM_|DEEPSEEK_|ANTHROPIC_|OPENAI_)/.test(key)) delete process.env[key];
  // Keep BIOMNI_TEST_MODE: the loop above clears every BIOMNI_* key, including
  // the test-mode flag that `scripts/test-env.ts` set. The funding fixture gate
  // requires it (`NODE_ENV=test` + `BIOMNI_TEST_MODE=1` + the epoch fixture).
  Object.assign(process.env, { BIOMNI_TEST_MODE: "1", BIOMNI_CHAT_LLM: "1", BIOMNI_SOURCE: "Custom", BIOMNI_LLM: "synthetic-model", BIOMNI_CUSTOM_BASE_URL: "https://model.invalid/v1", BIOMNI_CUSTOM_API_KEY: "synthetic-key" });
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { stdio: "pipe", timeout: 60000 });
  // Prisma cannot express the runtime DDL: CHECK constraints, immutability
  // triggers and the provenance row. Without it `submitRunSpec` fails closed
  // with `provenance_schema_not_ready`, and the plan proposal silently becomes
  // an "error" tool result instead of a card. Same migration set as
  // tests/agent-runtime.test.ts, on a freshly created database only.
  const sqlite = await import("node:sqlite");
  const migrated = new sqlite.DatabaseSync(db);
  try {
    migrated.exec("BEGIN IMMEDIATE");
    for (const table of ["AgentExecutionGrant", "RuntimeBillingCloseEvidence", "RuntimeBillingCloseIntent", "RuntimeExecutionProvenance", "RuntimeNeverStartedCancelProof", "RuntimeFundingDecision", "RuntimeFundingOrigin", "RuntimeFundingEpoch"]) {
      const count = migrated.prepare(`SELECT count(*) AS n FROM "${table}"`).get();
      assert.equal(Number(count?.n), 0, `refusing to replace nonempty ${table}`);
      migrated.exec(`DROP TABLE "${table}"`);
    }
    for (const file of [
      "20261102_a1_execution_grant.sql",
      "20261102_a1_closing_seal.sql",
      "20261102_runtime_billing_close_intent.sql",
      "20261102_runtime_execution_provenance.sql",
      "20261102_runtime_never_started_cancel.sql",
      "20261102_runtime_funding_origin.sql",
    ]) {
      migrated.exec(readFileSync(resolve("prisma/sql", file), "utf8"));
    }
    migrated.exec("COMMIT");
  } catch (error) { migrated.exec("ROLLBACK"); throw error; } finally { migrated.close(); }
  // A proposal freezes credits through the funding origin, which is fail-closed
  // without an operator pin. Scope a verifier to this freshly owned fixture
  // database only; it is not evidence of a production funding epoch.
  setFundingFixtureResolverForTests(async identity => ({
    epochId: `fixture-${identity.userId}`,
    options: { testOnlyVerifier: verifier },
  }));
  const { prisma } = await import("../src/lib/db");
  await prisma.user.create({ data: { id: owner, nickname: owner, orgName: "test", phone: "13900009992", wallet: { create: { availableFen: 50000 } } } });
  await prisma.project.create({ data: { userId: owner, name: "Research" } });
  const project = await prisma.project.findFirstOrThrow({ where: { userId: owner }, select: { id: true } });
  // The funding origin is fail-closed: it trusts an epoch row whose scope is
  // bound to this user and project. Seed exactly that row, with the digest the
  // verifier recomputes.
  const scopeJson = JSON.stringify({ projectId: project.id, userId: owner, version: 1 });
  const evidenceJson = JSON.stringify({ deploymentId: "synthetic-scientific-dialogue", inFlightReconciled: true, oldEntrypointsDisabled: true, verificationRecordId: "synthetic-scientific-dialogue" });
  const epoch = { epochId: `fixture-${owner}`, protocol: "local-funding-origin-v1" as const, authority: "local" as const, scopeJson, evidenceJson };
  await prisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)", epoch.epochId, epoch.protocol, epoch.authority, scopeJson, evidenceJson, fundingEpochDigest(epoch), "active");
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
  await assertNoPlanLayer(prisma);
  const params = (planCard as { plan: { params: Record<string, unknown>; status: string } }).plan.params;
  assert.equal((planCard as { plan: { status: string } }).plan.status, "draft", "approval words in a form never approve/lock the plan");
  assert.equal(params.execution, "a1");
  assert.match(String(params.goal), /Paired design adjusted for age/);
  assert.match(String(params.goal), /donor pairing/);
  assert.match(String(params.goal), /Plan a paired proteomics/);
  assert.equal((await prisma.userWallet.findUniqueOrThrow({ where: { userId: owner } })).frozenFen, 0);
  const replay = await chat({ conversationId: first.conversationId, clarification: submission });
  assert.equal(replay.replayed, true);
  assert.equal(requests.length, 2);
  await assertNoPlanLayer(prisma);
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
