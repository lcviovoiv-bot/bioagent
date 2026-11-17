import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertNoPlanLayer } from "./support/plan-layer";
import { execFileSync } from "node:child_process";
import { mkdir, rm, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { fundingEpochDigest, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";

// The default A1 gate is biomni since decision D1. These tests exercise the
// frozen clarification lifecycle, so each test starts on the explicit rollback
// switch; tests that need the biomni gate wrap themselves in withBiomniGate().
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
const fixtureVerifier: FundingEpochVerifier = async (claim) => ({ authorized: true, epochId: claim.epochId, protocol: claim.protocol, authority: claim.authority, scopeJson: claim.scopeJson, evidenceDigest: claim.evidenceDigest });
beforeEach(() => {
  process.env.BIOGENIUS_A1_GATE = "frozen";
});

/**
 * The two HTTP entries (JSON + SSE) against a throwaway SQLite file.
 *
 * Every negative case asserts database side effects, not just reply text: no
 * AnalysisPlan, AgentRun, Job or TaskBill appears and the wallet stays put.
 *
 * The URL is ABSOLUTE (`file:<cwd>/prisma/...`) so the Prisma CLI and the
 * generated Prisma client resolve the same file regardless of the schema dir
 * the client was generated against. The file is created explicitly before
 * `db push` so the push never depends on relative-path resolution.
 */
const dbPath = join(process.cwd(), "prisma", "chat-clarification.db").replace(/\\/g, "/");
const dbUrl = `file:${dbPath}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_CHAT_LLM = "0";
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.HPC_ADAPTER = "mock";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const OWNER = "u-dlg-owner";
const OTHER = "u-dlg-other";
let ownerToken = "";
let otherToken = "";
let projectId = "";

type ChatBody = {
  query?: string;
  conversationId?: string;
  clarification?: unknown;
  mode?: string;
};

async function call(
  path: string,
  init: { method?: string; token?: string; user?: string; body?: ChatBody } = {},
): Promise<Response> {
  const request = new Request(`http://localhost${path}`, {
    method: init.method || "POST",
    headers: {
      "Content-Type": "application/json",
      "x-user-id": init.user ?? OWNER,
      "x-auth-token": init.token ?? ownerToken,
    },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });
  if (path.startsWith("/api/chat/stream")) {
    const { POST } = await import("../src/app/api/chat/stream/route");
    return POST(request);
  }
  const { GET, POST } = await import("../src/app/api/chat/route");
  return init.method === "GET" ? GET(request) : POST(request);
}

async function counts(prisma: PrismaClient) {
  const [drafts, runs, jobs, bills, wallet] = await Promise.all([
    prisma.agentRun.count({ where: { userId: OWNER } }),
    prisma.agentRun.count(),
    prisma.job.count({ where: { userId: OWNER } }),
    prisma.taskBill.count({ where: { userId: OWNER } }),
    prisma.userWallet.findUniqueOrThrow({ where: { userId: OWNER } }),
  ]);
  return { drafts, runs, jobs, bills, frozen: wallet.frozenFen, available: wallet.availableFen };
}

async function newConversation(prisma: PrismaClient, userId = OWNER) {
  const conversation = await prisma.conversation.create({ data: { userId, projectId: null } });
  return conversation.id;
}

before(async () => {
  await mkdir(dirname(dbPath), { recursive: true });
  await rm(dbPath, { force: true }).catch(() => undefined);
  await writeFile(dbPath, "", "utf8");
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate", "--accept-data-loss"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  // `db push` cannot express the runtime CHECK constraints and triggers: the
  // draft path seals provenance and reads a funding epoch inside its own
  // transaction. Replay the canonical DDL on the freshly pushed database.
  const { installCanonicalRuntimeSchema } = await import("./fixtures/runtime-schema-setup");
  const { DatabaseSync } = await import("node:sqlite");
  const migrated = new DatabaseSync(dbPath);
  try { installCanonicalRuntimeSchema(migrated as unknown as Parameters<typeof installCanonicalRuntimeSchema>[0]); } finally { migrated.close(); }
  setFundingFixtureResolverForTests(async (identity) => ({ epochId: `fixture-${identity.userId}`, options: { testOnlyVerifier: fixtureVerifier } }));
  const prisma = new PrismaClient();
  for (const [id, phone] of [
    [OWNER, "13900009101"],
    [OTHER, "13900009102"],
  ] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "x", phone, wallet: { create: { availableFen: 50000, frozenFen: 0 } } },
    });
  }
  const project = await prisma.project.create({ data: { userId: OWNER, name: "dlg" } });
  projectId = project.id;
  // Synthetic funding epoch for this fixture database only; a chat draft now
  // carries its funding origin from creation, exactly like `POST /api/runs`.
  const scopeJson = JSON.stringify({ projectId, userId: OWNER, version: 1 });
  const evidenceJson = JSON.stringify({ deploymentId: "synthetic-runtime-fixture", inFlightReconciled: true, oldEntrypointsDisabled: true, verificationRecordId: "synthetic-runtime-fixture" });
  const epoch = { epochId: `fixture-${OWNER}`, protocol: "local-funding-origin-v1" as const, authority: "local" as const, scopeJson, evidenceJson };
  await prisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)", epoch.epochId, epoch.protocol, epoch.authority, scopeJson, evidenceJson, fundingEpochDigest(epoch), "active");
  await prisma.$disconnect();

  const auth = await import("../src/lib/auth");
  ownerToken = await auth.createUserSession(OWNER);
  otherToken = await auth.createUserSession(OTHER);
});

after(async () => {
  setFundingFixtureResolverForTests(undefined);
  await unlink(`${dbPath}-journal`).catch(() => undefined);
  await unlink(dbPath).catch(() => undefined);
});

describe("POST /api/chat — vague request asks instead of drafting", () => {
  it("returns a clarification card and creates no plan, run, job, bill or freeze", async () => {
    const prisma = new PrismaClient();
    const before = await counts(prisma);
    const conversationId = await newConversation(prisma);

    const res = await call("/api/chat", {
      body: { query: "帮我做个 RNA-seq 差异分析", conversationId },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      reply: string;
      cards: { kind: string; questions?: { id: string }[] }[];
      decision: { action: string; family: string };
    };
    assert.equal(body.decision.action, "clarify");
    assert.equal(body.decision.family, "rnaseq_generic");
    const card = body.cards.find((entry) => entry.kind === "clarification");
    assert.ok(card, "expected a clarification card");
    assert.ok((card?.questions ?? []).length >= 1);
    assert.doesNotMatch(body.reply, /已起草|锁定计划|积分\/样本/);

    const afterCounts = await counts(prisma);
    assert.equal(afterCounts.drafts, before.drafts, "no AnalysisPlan");
    assert.equal(afterCounts.runs, before.runs, "no AgentRun");
    assert.equal(afterCounts.jobs, before.jobs, "no Job");
    assert.equal(afterCounts.bills, before.bills, "no TaskBill");
    assert.equal(afterCounts.frozen, 0, "nothing frozen");
    assert.equal(afterCounts.available, before.available);

    // The GET view is the authority on the card's state after a reload.
    const history = await call(`/api/chat?conversationId=${conversationId}`, { method: "GET" });
    const payload = (await history.json()) as {
      messages: { role: string; clarificationState?: { status: string; cardId: string } }[];
    };
    const withState = payload.messages.find((message) => message.clarificationState);
    assert.ok(withState);
    assert.equal(withState?.clarificationState?.status, "pending");
    await prisma.$disconnect();
  });

  it("answers a knowledge question without any card or plan", async () => {
    const prisma = new PrismaClient();
    const before = await counts(prisma);
    const conversationId = await newConversation(prisma);
    const res = await call("/api/chat", {
      body: { query: "FDR 是什么？", conversationId },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { decision: { action: string }; cards: { kind: string }[] };
    assert.equal(body.decision.action, "explain");
    assert.equal(body.cards.some((card) => card.kind === "clarification"), false);
    assert.equal(body.cards.some((card) => card.kind === "plan"), false);
    const afterCounts = await counts(prisma);
    assert.equal(afterCounts.drafts, before.drafts);
    assert.equal(afterCounts.jobs, before.jobs);
    assert.equal(afterCounts.frozen, 0);
    await prisma.$disconnect();
  });
});

describe("POST /api/chat — clarification submission", () => {
  it("claims once, replays idempotently, and refuses a second or conflicting submission", async () => {
    const prisma = new PrismaClient();
    const conversationId = await newConversation(prisma);
    const first = await call("/api/chat", {
      body: { query: "帮我做个 RNA-seq 差异分析", conversationId },
    });
    const firstBody = (await first.json()) as { cards: { kind: string; id: string }[] };
    const card = firstBody.cards.find((entry) => entry.kind === "clarification");
    assert.ok(card);
    const cardId = card!.id;
    const before = await counts(prisma);

    const submission = {
      cardId,
      submissionId: "attempt-1",
      answers: [{ questionId: "data_source", optionIds: ["counts"] }, { questionId: "comparison", optionIds: ["infer"] }, { questionId: "thresholds", optionIds: ["standard"] }, { questionId: "deliverables", optionIds: ["essentials"] }],
    };
    const accepted = await call("/api/chat", {
      body: { query: "提交澄清回答", conversationId, clarification: submission },
    });
    assert.equal(accepted.status, 200);
    const acceptedBody = (await accepted.json()) as { clarificationState: { status: string; submissionId: string } };
    assert.equal(acceptedBody.clarificationState.status, "submitted");
    assert.equal(acceptedBody.clarificationState.submissionId, "attempt-1");

    const afterFirst = await counts(prisma);
    assert.equal(afterFirst.drafts, before.drafts, "answering is context, not a plan");
    assert.equal(afterFirst.jobs, before.jobs);
    assert.equal(afterFirst.frozen, 0);

    // Same submissionId + same normalized answers: replay, no second turn.
    const replay = await call("/api/chat", {
      body: { query: "提交澄清回答", conversationId, clarification: submission },
    });
    assert.equal(replay.status, 200);
    const replayBody = (await replay.json()) as { replayed: boolean; reply: string };
    assert.equal(replayBody.replayed, true);
    assert.ok(replayBody.reply.length > 0, "a replay still returns the stored answer");
    assert.equal((await counts(prisma)).drafts, before.drafts, "replay creates nothing");

    // Different content under the same id is a conflict, not an overwrite.
    const conflicting = await call("/api/chat", {
      body: {
        query: "提交澄清回答",
        conversationId,
        clarification: { ...submission, answers: [{ questionId: "data_source", optionIds: ["fastq"] }, { questionId: "comparison", optionIds: ["infer"] }, { questionId: "thresholds", optionIds: ["standard"] }, { questionId: "deliverables", optionIds: ["essentials"] }] },
      },
    });
    assert.equal(conflicting.status, 409);
    assert.equal(((await conflicting.json()) as { code: string }).code, "clarification_conflict");

    const secondAttempt = await call("/api/chat", {
      body: {
        query: "提交澄清回答",
        conversationId,
        clarification: { ...submission, submissionId: "attempt-2" },
      },
    });
    assert.equal(secondAttempt.status, 409);
    assert.equal(((await secondAttempt.json()) as { code: string }).code, "clarification_conflict");

    const afterAll = await counts(prisma);
    assert.equal(afterAll.drafts, before.drafts);
    assert.equal(afterAll.frozen, 0);
    await prisma.$disconnect();
  });

  it("rejects forged options, unknown cards, foreign conversations and a missing conversationId", async () => {
    const prisma = new PrismaClient();
    const conversationId = await newConversation(prisma);
    const opened = await call("/api/chat", {
      body: { query: "帮我做个 RNA-seq 差异分析", conversationId },
    });
    const openedBody = (await opened.json()) as { cards: { kind: string; id: string }[] };
    const cardId = openedBody.cards.find((entry) => entry.kind === "clarification")!.id;

    const forged = await call("/api/chat", {
      body: {
        query: "提交澄清回答",
        conversationId,
        clarification: {
          cardId,
          submissionId: "attempt-1",
          answers: [{ questionId: "data_source", optionIds: ["invented"] }, { questionId: "comparison", optionIds: ["infer"] }, { questionId: "thresholds", optionIds: ["standard"] }, { questionId: "deliverables", optionIds: ["essentials"] }],
        },
      },
    });
    assert.equal(forged.status, 400);

    const unknown = await call("/api/chat", {
      body: {
        query: "提交澄清回答",
        conversationId,
        clarification: {
          cardId: "cl_forged",
          submissionId: "attempt-1",
          answers: [{ questionId: "data_source", optionIds: ["counts"] }, { questionId: "comparison", optionIds: ["infer"] }, { questionId: "thresholds", optionIds: ["standard"] }, { questionId: "deliverables", optionIds: ["essentials"] }],
        },
      },
    });
    assert.equal(unknown.status, 404);

    const foreign = await call("/api/chat", {
      token: otherToken,
      user: OTHER,
      body: {
        query: "提交澄清回答",
        conversationId,
        clarification: {
          cardId,
          submissionId: "attempt-1",
          answers: [{ questionId: "data_source", optionIds: ["counts"] }, { questionId: "comparison", optionIds: ["infer"] }, { questionId: "thresholds", optionIds: ["standard"] }, { questionId: "deliverables", optionIds: ["essentials"] }],
        },
      },
    });
    assert.equal(foreign.status, 404);
    assert.equal(((await foreign.json()) as { code: string }).code, "clarification_not_found");

    const noConversation = await call("/api/chat", {
      body: {
        query: "提交澄清回答",
        clarification: { cardId, submissionId: "attempt-1", answers: [] },
      },
    });
    assert.equal(noConversation.status, 400);
    await prisma.$disconnect();
  });

  it("does not let 批准 typed as an answer reach the lock plan path", async () => {
    const prisma = new PrismaClient();
    const conversationId = await newConversation(prisma);
    const opened = await call("/api/chat", {
      body: { query: "帮我做个 RNA-seq 差异分析", conversationId },
    });
    const cardId = ((await opened.json()) as { cards: { kind: string; id: string }[] }).cards.find(
      (entry) => entry.kind === "clarification",
    )!.id;
    const before = await counts(prisma);

    const res = await call("/api/chat", {
      body: {
        query: "提交澄清回答",
        conversationId,
        clarification: {
          cardId,
          submissionId: "attempt-approve",
          answers: [{ questionId: "data_source", optionIds: ["counts"], text: "批准" }, { questionId: "comparison", optionIds: ["infer"] }, { questionId: "thresholds", optionIds: ["standard"] }, { questionId: "deliverables", optionIds: ["essentials"] }],
        },
      },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { decision: { action: string }; reply: string };
    assert.notEqual(body.decision.action, "propose");
    assert.doesNotMatch(body.reply, /计划已锁定|已进入执行队列/);
    const afterCounts = await counts(prisma);
    assert.equal(afterCounts.jobs, before.jobs);
    assert.equal(afterCounts.frozen, 0);
    await assertNoPlanLayer(prisma, "the chat path locks nothing and writes no plan row");
    await prisma.$disconnect();
  });
});

describe("POST /api/chat — a complete dataset really proposes", () => {
  it("drafts only after the missing group column is answered, and still does not freeze", async () => {
    const prisma = new PrismaClient();
    const dir = join(process.cwd(), "blobs", OWNER, projectId, "in");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "dlg_counts.tsv"), "gene\tctrl1\tctrl2\ttreat1\ttreat2\nTp53\t1\t2\t3\t4\n", "utf8");
    await writeFile(join(dir, "dlg_metadata.tsv"), "sample\ttissue\tage\nctrl1\tliver\t4\nctrl2\tliver\t5\ntreat1\tlung\t6\ntreat2\tlung\t7\n", "utf8");
    await prisma.projectFile.createMany({
      data: [
        {
          projectId,
          kind: "counts",
          name: "dlg_counts.tsv",
          relPath: `${OWNER}/${projectId}/in/dlg_counts.tsv`,
          size: 40,
        },
        {
          projectId,
          kind: "metadata",
          name: "dlg_metadata.tsv",
          relPath: `${OWNER}/${projectId}/in/dlg_metadata.tsv`,
          size: 60,
        },
      ],
    });
    const conversationId = await newConversation(prisma);

    try {
      const asked = await call("/api/chat", {
        body: { query: "用我的 counts 做差异分析", conversationId },
      });
      const askedBody = (await asked.json()) as {
        decision: { action: string; missing: string[] };
        cards: { kind: string; id: string; questions: { id: string; options: { id: string; label: string }[] }[] }[];
      };
      assert.equal(askedBody.decision.action, "clarify");
      assert.deepEqual(askedBody.decision.missing, ["group_column"]);
      const card = askedBody.cards.find((entry) => entry.kind === "clarification")!;
      const question = card.questions.find((entry) => entry.id === "group_column")!;
      assert.deepEqual(
        question.options.map((option) => option.label),
        ["sample", "tissue", "age"],
        "options come from the real metadata header",
      );
      const tissue = question.options.find((option) => option.label === "tissue")!;
      assert.equal((await counts(prisma)).drafts, 0, "asking must not draft");

      const answered = await call("/api/chat", {
        body: {
          query: "提交澄清回答",
          conversationId,
          clarification: {
            cardId: card.id,
            submissionId: "group-1",
            answers: [{ questionId: "group_column", optionIds: [tissue.id] }],
          },
        },
      });
      assert.equal(answered.status, 200);
      const answeredBody = (await answered.json()) as {
        decision: { action: string };
        cards: { kind: string; plan?: { status: string; pipelineId: string } }[];
      };
      assert.equal(answeredBody.decision.action, "propose");
      const planCard = answeredBody.cards.find((entry) => entry.kind === "plan");
      assert.ok(planCard?.plan, "a complete dataset drafts a plan");
      assert.equal(planCard?.plan?.status, "draft");
      assert.equal(planCard?.plan?.pipelineId, "bulk-rnaseq-v1");

      const snapshot = await counts(prisma);
      assert.equal(snapshot.drafts, 1);
      assert.equal(snapshot.jobs, 0, "draft is not a submitted job");
      assert.equal(snapshot.bills, 0, "no bill before the task-card approve");
      assert.equal(snapshot.frozen, 0, "drafting never freezes credits");
    } finally {
      await prisma.projectFile.deleteMany({ where: { projectId } });
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      await prisma.$disconnect();
    }
  });
});

describe("POST /api/chat — retry after a persisted draft is idempotent (CTRL-221-retry)", () => {
  it("does not duplicate a draft when a trailing write fails after the draft was persisted (CTRL-221-retry)", async () => {
    const prisma = new PrismaClient();
    const dir = join(process.cwd(), "blobs", OWNER, projectId, "in-retry");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "retry_counts.tsv"), "gene\tctrl1\tctrl2\ttreat1\ttreat2\nTp53\t1\t2\t3\t4\n", "utf8");
    await writeFile(
      join(dir, "retry_metadata.tsv"),
      "sample\ttissue\tage\nctrl1\tliver\t4\nctrl2\tliver\t5\ntreat1\tlung\t6\ntreat2\tlung\t7\n",
      "utf8",
    );
    await prisma.projectFile.createMany({
      data: [
        {
          projectId,
          kind: "counts",
          name: "retry_counts.tsv",
          relPath: `${OWNER}/${projectId}/in-retry/retry_counts.tsv`,
          size: 40,
        },
        {
          projectId,
          kind: "metadata",
          name: "retry_metadata.tsv",
          relPath: `${OWNER}/${projectId}/in-retry/retry_metadata.tsv`,
          size: 60,
        },
      ],
    });
    const conversationId = await newConversation(prisma);

    try {
      // 1. Open the card that asks for the missing group column.
      const opened = await call("/api/chat", {
        body: { query: "用我的 counts 做差异分析", conversationId },
      });
      assert.equal(opened.status, 200);
      const openedBody = (await opened.json()) as {
        cards: { kind: string; id: string; questions: { id: string; options: { id: string; label: string }[] }[] }[];
      };
      const card = openedBody.cards.find((entry) => entry.kind === "clarification")!;
      assert.ok(card, "expected the group_column clarification card");
      const question = card.questions.find((entry) => entry.id === "group_column")!;
      const tissue = question.options.find((option) => option.label === "tissue")!;

      const before = await counts(prisma);
      const submission = {
        cardId: card.id,
        submissionId: "retry-1",
        answers: [{ questionId: "group_column", optionIds: [tissue.id] }],
      };

      // 2. Inject the real probe: the draft run and assistant message are
      //    persisted BEFORE runZhisheng's trailing cleanup writes, so a throw
      //    there is not proof of "no side effects". The engine exposes a fault
      //    seam at exactly that point; use it instead of monkey-patching a
      //    retired Prisma model.
      const { clarificationFinalizeFaults } = await import("../src/lib/agent/engine");
      clarificationFinalizeFaults.add("card-cleanup");

      let first: Response;
      try {
        first = await call("/api/chat", {
          body: { query: "提交澄清回答", conversationId, clarification: submission },
        });
      } finally {
        clarificationFinalizeFaults.delete("card-cleanup");
      }

      assert.equal(first.status, 409, "a persisted draft must not be reopened as pending");
      const firstBody = (await first.json()) as { code: string; retryable: boolean };
      assert.equal(firstBody.code, "clarification_processing");
      assert.equal(firstBody.retryable, true);

      const afterFirst = await counts(prisma);
      assert.equal(afterFirst.drafts, before.drafts + 1, "exactly one draft run despite the injected post-draft fault");
      assert.equal(afterFirst.frozen, before.frozen, "wallet freeze unchanged");
      assert.equal(afterFirst.available, before.available, "wallet available unchanged");

      // 3. Same submissionId + same content retry must NOT create a second plan.
      //    The result is already durable (assistant row + plan), so the retry
      //    now RECOVERS it side-effect-free instead of reporting a forever 409.
      const retry = await call("/api/chat", {
        body: { query: "提交澄清回答", conversationId, clarification: submission },
      });
      assert.equal(retry.status, 200);
      const retryBody = (await retry.json()) as {
        replayed: boolean;
        reply: string;
        clarificationState: { status: string; submissionId: string };
      };
      assert.equal(retryBody.replayed, true, "the durable result is replayed, not re-run");
      assert.equal(retryBody.clarificationState.status, "submitted");
      assert.equal(retryBody.clarificationState.submissionId, "retry-1");
      assert.ok(retryBody.reply.length > 0, "the recovered turn returns the persisted answer");

      const afterRetry = await counts(prisma);
      assert.equal(afterRetry.drafts, afterFirst.drafts, "recovery must not duplicate the draft (1, not 2)");
      assert.equal(afterRetry.frozen, before.frozen, "wallet freeze unchanged after recovery");
      assert.equal(afterRetry.available, before.available, "wallet available unchanged after recovery");

      // Recovery promoted the card to submitted without reopening it as pending.
      const state = await import("../src/lib/agent/clarification-state");
      const records = await state.listClarificationRecords({ conversationId, userId: OWNER });
      const record = records.find((entry) => entry.card.id === card.id)!;
      assert.ok(record, "card record still present");
      assert.equal(record.record.status, "submitted", "recovery completed the card instead of leaving it processing");
    } finally {
      await prisma.projectFile.deleteMany({ where: { projectId } });
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      await prisma.$disconnect();
    }
  });
});

describe("POST /api/chat/stream — preflight and events", () => {
  it("rejects a consumed card with a real HTTP error before the stream opens", async () => {
    const prisma = new PrismaClient();
    const conversationId = await newConversation(prisma);
    const opened = await call("/api/chat", {
      body: { query: "帮我做个 RNA-seq 差异分析", conversationId },
    });
    const cardId = ((await opened.json()) as { cards: { kind: string; id: string }[] }).cards.find(
      (entry) => entry.kind === "clarification",
    )!.id;

    const accepted = await call("/api/chat/stream", {
      body: {
        query: "提交澄清回答",
        conversationId,
        clarification: {
          cardId,
          submissionId: "stream-1",
          answers: [{ questionId: "data_source", optionIds: ["counts"] }, { questionId: "comparison", optionIds: ["infer"] }, { questionId: "thresholds", optionIds: ["standard"] }, { questionId: "deliverables", optionIds: ["essentials"] }],
        },
      },
    });
    assert.equal(accepted.status, 200);
    assert.match(accepted.headers.get("content-type") || "", /text\/event-stream/);
    const text = await accepted.text();
    assert.match(text, /event: reply/);
    assert.match(text, /event: done/);

    const stale = await call("/api/chat/stream", {
      body: {
        query: "提交澄清回答",
        conversationId,
        clarification: {
          cardId,
          submissionId: "stream-1",
          answers: [{ questionId: "data_source", optionIds: ["fastq"] }, { questionId: "comparison", optionIds: ["infer"] }, { questionId: "thresholds", optionIds: ["standard"] }, { questionId: "deliverables", optionIds: ["essentials"] }],
        },
      },
    });
    assert.equal(stale.status, 409, "conflicts are HTTP errors, not a 200 with an error event");
    assert.equal(((await stale.json()) as { code: string }).code, "clarification_conflict");

    const forged = await call("/api/chat/stream", {
      body: {
        query: "提交澄清回答",
        conversationId,
        clarification: { cardId, submissionId: "stream-2", answers: [{ questionId: "data_source", optionIds: ["x"] }, { questionId: "comparison", optionIds: ["infer"] }, { questionId: "thresholds", optionIds: ["standard"] }, { questionId: "deliverables", optionIds: ["essentials"] }] },
      },
    });
    assert.equal(forged.status, 400);
    await prisma.$disconnect();
  });

  it("emits a clarification card over SSE for a vague request", async () => {
    const prisma = new PrismaClient();
    const conversationId = await newConversation(prisma);
    const res = await call("/api/chat/stream", {
      body: { query: "帮我做个 RNA-seq 差异分析", conversationId },
    });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /"kind":"clarification"/);
    assert.match(text, /event: done/);
    await prisma.$disconnect();
  });
});

describe("tool dispatch must not draft on a non-propose turn (P1-②)", () => {
  // A routed Biomni tool drafts a plan through the gateway. On an
  // explain/inspect/clarify turn the model may still emit a tool call; the
  // dispatch gate must refuse it upstream so no AnalysisPlan appears.
  it("refuses a routed tool when the turn may not draft", async () => {
    const prisma = new PrismaClient();
    const before = await counts(prisma);
    const { dispatchAgentTool } = await import("../src/lib/agent/engine");

    const out = await dispatchAgentTool("run_python_repl", "{}", {
      projectId,
      userId: OWNER,
      mayDraft: false,
    });
    assert.match(out, /只读回答阶段|不会起草|确认/);
    const afterCounts = await counts(prisma);
    assert.equal(afterCounts.drafts, before.drafts, "a refused routed tool creates no plan");
    assert.equal(afterCounts.jobs, before.jobs, "no job");
    assert.equal(afterCounts.frozen, 0, "no freeze");
    await prisma.$disconnect();
  });

  it("still allows a read-only native tool on a non-propose turn", async () => {
    const { dispatchAgentTool } = await import("../src/lib/agent/engine");
    const out = await dispatchAgentTool("find_restriction_sites", JSON.stringify({ dna_sequence: "GAATTC" }), {
      projectId,
      userId: OWNER,
      mayDraft: false,
    });
    assert.equal(typeof out, "string");
    assert.ok(out.length > 0);
  });
});

describe("POST /api/chat — finalization fault injection (CTRL-230-finalization)", () => {
  async function seedRnaCounts(prisma: PrismaClient, tag: string) {
    const dir = join(process.cwd(), "blobs", OWNER, projectId, tag);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${tag}_counts.tsv`), "gene\tctrl1\tctrl2\ttreat1\ttreat2\nTp53\t1\t2\t3\t4\n", "utf8");
    await writeFile(join(dir, `${tag}_metadata.tsv`), "sample\ttissue\nctrl1\tliver\nctrl2\tliver\ntreat1\tlung\ntreat2\tlung\n", "utf8");
    await prisma.projectFile.createMany({
      data: [
        { projectId, kind: "counts", name: `${tag}_counts.tsv`, relPath: `${OWNER}/${projectId}/${tag}/${tag}_counts.tsv`, size: 40 },
        { projectId, kind: "metadata", name: `${tag}_metadata.tsv`, relPath: `${OWNER}/${projectId}/${tag}/${tag}_metadata.tsv`, size: 50 },
      ],
    });
    return dir;
  }

  async function openGroupColumnCard(prisma: PrismaClient, conversationId: string) {
    const opened = await call("/api/chat", {
      body: { query: "用我的 counts 做差异分析", conversationId },
    });
    assert.equal(opened.status, 200);
    const body = (await opened.json()) as {
      cards: { kind: string; id: string; questions: { id: string; options: { id: string; label: string }[] }[] }[];
    };
    const card = body.cards.find((entry) => entry.kind === "clarification");
    assert.ok(card, "expected the group_column clarification card");
    const question = card!.questions.find((entry) => entry.id === "group_column");
    assert.ok(question, "expected the group_column question");
    const tissue = question!.options.find((option) => option.label === "tissue");
    assert.ok(tissue, "expected a tissue option");
    return { card: card!, tissue: tissue! };
  }

  it("plan-bind fault: keeps processing, then replays the already-bound plan without duplication", async () => {
    const prisma = new PrismaClient();
    const dir = await seedRnaCounts(prisma, "fault-plan-bind");
    const conversationId = await newConversation(prisma);
    try {
      const { card, tissue } = await openGroupColumnCard(prisma, conversationId);
      const clarification = {
        cardId: card.id,
        submissionId: "fault-plan-bind-1",
        answers: [{ questionId: "group_column", optionIds: [tissue.id] }],
      };
      const before = await counts(prisma);
      const existingRunIds = new Set(
        (await prisma.agentRun.findMany({ where: { userId: OWNER }, select: { id: true } })).map((r) => r.id),
      );

      const { clarificationFinalizeFaults } = await import("../src/lib/agent/engine");
      clarificationFinalizeFaults.add("plan-bind");
      let first: Response;
      try {
        first = await call("/api/chat", {
          body: { query: "提交澄清回答", conversationId, clarification },
        });
      } finally {
        clarificationFinalizeFaults.delete("plan-bind");
      }

      assert.equal(first.status, 409);
      const firstBody = (await first.json()) as { code: string; retryable: boolean };
      assert.equal(firstBody.code, "clarification_processing");
      assert.equal(firstBody.retryable, true);

      const afterFirst = await counts(prisma);
      assert.equal(afterFirst.drafts, before.drafts + 1, "exactly one draft run despite the injected fault");
      assert.equal(afterFirst.frozen, before.frozen, "no freeze");
      assert.equal(afterFirst.available, before.available, "no debit");
      const draft = await prisma.agentRun.findFirstOrThrow({
        where: { userId: OWNER, id: { notIn: [...existingRunIds] } },
      });
      assert.equal(draft.conversationId, conversationId, "the A1 draft run is bound at creation before finalization fails");

      const retry = await call("/api/chat", {
        body: { query: "提交澄清回答", conversationId, clarification },
      });
      assert.equal(retry.status, 200);
      const retryBody = (await retry.json()) as {
        replayed: boolean;
        clarificationState: { status: string; submissionId: string };
      };
      assert.equal(retryBody.replayed, true, "the durable result is replayed, not re-run");
      assert.equal(retryBody.clarificationState.status, "submitted");
      assert.equal(retryBody.clarificationState.submissionId, clarification.submissionId);

      const afterRetry = await counts(prisma);
      assert.equal(afterRetry.drafts, afterFirst.drafts, "recovery must not draft a second run");
      assert.equal(afterRetry.frozen, before.frozen, "no freeze after recovery");
      const bound = await prisma.agentRun.findUniqueOrThrow({ where: { id: draft.id } });
      assert.equal(bound.conversationId, conversationId, "recovery preserves the draft run's conversation binding");
    } finally {
      await prisma.projectFile.deleteMany({ where: { projectId } });
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      await prisma.$disconnect();
    }
  });

  it("card-cleanup fault: keeps processing, then the retry replays without duplication", async () => {
    const prisma = new PrismaClient();
    const dir = await seedRnaCounts(prisma, "fault-card-cleanup");
    const conversationId = await newConversation(prisma);
    try {
      const { card, tissue } = await openGroupColumnCard(prisma, conversationId);
      const clarification = {
        cardId: card.id,
        submissionId: "fault-card-cleanup-1",
        answers: [{ questionId: "group_column", optionIds: [tissue.id] }],
      };
      const before = await counts(prisma);
      const existingRunIds = new Set(
        (await prisma.agentRun.findMany({ where: { userId: OWNER }, select: { id: true } })).map((r) => r.id),
      );

      const { clarificationFinalizeFaults } = await import("../src/lib/agent/engine");
      clarificationFinalizeFaults.add("card-cleanup");
      let first: Response;
      try {
        first = await call("/api/chat", {
          body: { query: "提交澄清回答", conversationId, clarification },
        });
      } finally {
        clarificationFinalizeFaults.delete("card-cleanup");
      }

      assert.equal(first.status, 409);
      assert.equal(((await first.json()) as { code: string }).code, "clarification_processing");
      const afterFirst = await counts(prisma);
      assert.equal(afterFirst.drafts, before.drafts + 1, "exactly one draft run despite the injected fault");
      const draft = await prisma.agentRun.findFirstOrThrow({
        where: { userId: OWNER, id: { notIn: [...existingRunIds] } },
      });
      assert.equal(draft.conversationId, conversationId, "the A1 draft run is bound at creation before finalization fails");

      const retry = await call("/api/chat", {
        body: { query: "提交澄清回答", conversationId, clarification },
      });
      assert.equal(retry.status, 200);
      const retryBody = (await retry.json()) as { replayed: boolean; clarificationState: { status: string } };
      assert.equal(retryBody.replayed, true);
      assert.equal(retryBody.clarificationState.status, "submitted");

      const afterRetry = await counts(prisma);
      assert.equal(afterRetry.drafts, afterFirst.drafts, "recovery must not draft a second run");
      const bound = await prisma.agentRun.findUniqueOrThrow({ where: { id: draft.id } });
      assert.equal(bound.conversationId, conversationId, "recovery preserves the draft run's conversation binding");
    } finally {
      await prisma.projectFile.deleteMany({ where: { projectId } });
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      await prisma.$disconnect();
    }
  });
});

// WP2-5 (revised 2026-11-12): Biomni gate must NOT refuse clarification with
// clarification_disabled_in_biomni_mode. Submission may still fail for a missing
// card / lifecycle reason, but never that disable code. GET history is unaffected.
describe("biomni gate keeps clarification available", () => {
  const SUBMISSION = {
    cardId: "cl_biomni_gate",
    submissionId: "sub_biomni_gate_1",
    answers: [{ questionId: "data_source", optionIds: ["counts"], text: "" }],
  };

  async function withBiomniGate<T>(fn: () => Promise<T>): Promise<T> {
    const previous = process.env.BIOGENIUS_A1_GATE;
    process.env.BIOGENIUS_A1_GATE = "biomni";
    try {
      return await fn();
    } finally {
      if (previous === undefined) delete process.env.BIOGENIUS_A1_GATE;
      else process.env.BIOGENIUS_A1_GATE = previous;
    }
  }

  it("POST /api/chat under biomni gate never returns clarification_disabled_in_biomni_mode", async () => {
    const prisma = new PrismaClient();
    try {
      const conversationId = await newConversation(prisma);
      const before = await counts(prisma);
      await withBiomniGate(async () => {
        const res = await call("/api/chat", { body: { conversationId, clarification: SUBMISSION } });
        const body = (await res.json().catch(() => ({}))) as { code?: string };
        // Missing card may still 4xx/409 for lifecycle reasons — never the disable code.
        assert.notEqual(body.code, "clarification_disabled_in_biomni_mode");
      });
      assert.deepEqual(await counts(prisma), before, "a rejected clarification never drafts/charges");
    } finally {
      await prisma.$disconnect();
    }
  });

  it("POST /api/chat/stream under biomni gate never returns clarification_disabled_in_biomni_mode", async () => {
    const prisma = new PrismaClient();
    try {
      const conversationId = await newConversation(prisma);
      const before = await counts(prisma);
      await withBiomniGate(async () => {
        const res = await call("/api/chat/stream", { body: { conversationId, clarification: SUBMISSION } });
        // Preflight may reject a missing card as JSON before the stream opens.
        if ((res.headers.get("content-type") ?? "").includes("application/json")) {
          const body = (await res.json().catch(() => ({}))) as { code?: string };
          assert.notEqual(body.code, "clarification_disabled_in_biomni_mode");
        }
      });
      assert.deepEqual(await counts(prisma), before);
    } finally {
      await prisma.$disconnect();
    }
  });

  it("frozen gate keeps its clarification lifecycle (no biomni refusal code)", async () => {
    const prisma = new PrismaClient();
    const previous = process.env.BIOGENIUS_A1_GATE;
    // The default gate is biomni since D1; the frozen lifecycle needs the
    // explicit rollback switch.
    process.env.BIOGENIUS_A1_GATE = "frozen";
    try {
      const conversationId = await newConversation(prisma);
      const before = await counts(prisma);
      const res = await call("/api/chat", { body: { conversationId, clarification: SUBMISSION } });
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      assert.notEqual(body.code, "clarification_disabled_in_biomni_mode");
      assert.deepEqual(await counts(prisma), before, "a rejected clarification never drafts/charges");
    } finally {
      if (previous === undefined) delete process.env.BIOGENIUS_A1_GATE;
      else process.env.BIOGENIUS_A1_GATE = previous;
      await prisma.$disconnect();
    }
  });

  it("GET /api/chat history is unaffected by the gate", async () => {
    const prisma = new PrismaClient();
    try {
      const conversationId = await newConversation(prisma);
      await withBiomniGate(async () => {
        const res = await call("/api/chat", { method: "GET" });
        assert.equal(res.status, 200);
      });
      // The existing GET contract (no conversationId → empty thread) still answers.
      const res = await call("/api/chat?conversationId=" + encodeURIComponent(conversationId), { method: "GET" });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { conversationExists?: boolean; messages?: unknown[] };
      assert.equal(body.conversationExists, true);
      assert.deepEqual(body.messages, []);
    } finally {
      await prisma.$disconnect();
    }
  });
});
