import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  PLAN_UTTERANCE_COPY,
  classifyPlanUtterance,
  isPlanStartUtterance,
  isPlanLockUtterance,
  replyClaimsUncommittedRun,
  scrubUncommittedRunClaims,
  shouldInvokeLockApi,
} from "../src/lib/agent/plan-intent";

const dbUrl = process.env.TEST_PLAN_NL_DB_URL ?? "file:./plan-nl-confirm.db";
process.env.DATABASE_URL = dbUrl;
// Prisma resolves a relative sqlite URL against the schema directory baked into
// the generated client, which is the main checkout even when the suite runs from
// a git worktree. An absolute override keeps worktree runs off the shared file.
const dbFile = process.env.TEST_PLAN_NL_DB_URL ? dbUrl.replace(/^file:/, "") : "prisma/plan-nl-confirm.db";
process.env.HPC_ADAPTER = "mock";
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.BIOGENIUS_CHAT_LLM = "0";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const BANNED = /计划已确认并进入执行队列|正在提交分析网关|已进入执行队列/;

function read(rel: string) {
  return readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
}

describe("plan utterance classification", () => {
  it("maps confirm phrases to lock and start phrases to start", () => {
    for (const q of ["确认计划", "就按这份计划", "确认", "好的，确认计划", "请锁定计划", "锁定", "锁定计划"]) {
      assert.equal(classifyPlanUtterance(q), "lock", q);
      assert.equal(isPlanLockUtterance(q), true, q);
    }
    for (const q of ["批准", "批准执行", "请批准", "开始执行", "开始", "执行", "开跑", "下一步"]) {
      assert.equal(classifyPlanUtterance(q), "start", q);
      assert.equal(isPlanStartUtterance(q), true, q);
    }
    for (const q of ["确认一下数据对不对", "不要确认计划", "做单细胞 RNA-Seq 分析", "确认计划吗"]) {
      assert.equal(classifyPlanUtterance(q), null, q);
    }
  });

  it("calls the lock API only for a draft or locked plan", () => {
    assert.equal(shouldInvokeLockApi("确认计划", { id: "p1", status: "draft" }), "p1");
    assert.equal(shouldInvokeLockApi("锁定计划", { id: "p1", status: "locked" }), "p1");
    assert.equal(shouldInvokeLockApi("确认", { id: "p1", status: "" }), "p1");
    assert.equal(shouldInvokeLockApi("确认计划", { id: "p1", status: "confirmed" }), null);
    assert.equal(shouldInvokeLockApi("确认计划", { id: "p1", status: "confirming" }), null);
    assert.equal(shouldInvokeLockApi("开始执行", { id: "p1", status: "draft" }), null);
    assert.equal(shouldInvokeLockApi("你好", { id: "p1", status: "draft" }), null);
    assert.equal(shouldInvokeLockApi("确认计划", null), null);
  });

  it("strips queue claims and keeps the lock instruction", () => {
    const mixed = scrubUncommittedRunClaims("好的。计划已确认并进入执行队列。请稍后查看。");
    assert.equal(mixed, "好的。请稍后查看。");
    assert.equal(replyClaimsUncommittedRun(mixed), false);
    const only = scrubUncommittedRunClaims("正在提交分析网关");
    assert.equal(only, PLAN_UTTERANCE_COPY.scrubFallback);
    assert.equal(scrubUncommittedRunClaims(PLAN_UTTERANCE_COPY.locked), PLAN_UTTERANCE_COPY.locked);
    assert.equal(replyClaimsUncommittedRun(PLAN_UTTERANCE_COPY.locked), false);
    assert.equal(replyClaimsUncommittedRun(PLAN_UTTERANCE_COPY.startUnavailable), false);
  });

  it("wires spoken start and auto-start onto the same submit path", () => {
    const utterance = read("src/lib/agent/plan-utterance.ts");
    const engine = read("src/lib/agent/engine.ts");
    const autoStart = read("src/lib/agent/chat-autostart.ts");
    const lockRoute = read("src/app/api/plans/[id]/lock/route.ts");
    const chat = read("src/components/workbench/ChatPane.tsx");
    const chatRoute = read("src/app/api/chat/route.ts");
    assert.match(utterance, /lockChatPlan/);
    assert.match(utterance, /startChatPlan/);
    assert.match(autoStart, /lockChatPlan/);
    assert.match(autoStart, /confirmA1ChatPlan/);
    assert.match(lockRoute, /lockChatPlan/);
    assert.match(engine, /applyPlanUtterance/);
    assert.match(engine, /startChatPlan/);
    assert.match(engine, /scrubUncommittedRunClaims/);
    assert.match(engine, /不得说「计划已确认并进入执行队列」或「正在提交分析网关」/);
    assert.match(engine, /起草即执行/);
    assert.match(chatRoute, /autoStart: process\.env\.BIOGENIUS_CHAT_AUTO_START !== "0"/);
    assert.doesNotMatch(chat, /右侧任务卡/);
    assert.match(chat, /async function startPlan\(planId: string\)/);
    assert.match(chat, /\/api\/plans\/\$\{planId\}\/confirm/);
  });
});

async function seed(uid: string, phone: string) {
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: uid,
      nickname: uid,
      orgName: "x",
      phone,
      wallet: { create: { availableFen: 20000, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
  return { prisma, project };
}

describe("natural-language confirm locks, then approve freezes", () => {
  before(async () => {
    await rm(dbFile, { force: true }).catch(() => undefined);
    await rm(`${dbFile}-journal`, { force: true }).catch(() => undefined);
    execSync("npx prisma db push --skip-generate --accept-data-loss", {
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: "inherit",
    });
  });

  after(async () => {
    await rm(dbFile, { force: true }).catch(() => undefined);
    await rm(join(process.cwd(), "blobs", "nl-confirm"), { recursive: true, force: true }).catch(() => undefined);
  });

  it("确认计划 calls the lock path and does not claim the job is queued", async () => {
    const { createDraftPlan } = await import("../src/lib/hpc/jobs");
    const { runZhisheng } = await import("../src/lib/agent/engine");
    const uid = "u-nl-lock";
    const { prisma, project } = await seed(uid, "13900002001");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
      params: { plan: { plan: [{ description: "读取表格", tools: "table" }] } },
    });

    const first = await runZhisheng({ query: "确认计划", userId: uid, planId: plan.id });
    assert.equal(first.reply, PLAN_UTTERANCE_COPY.locked);
    assert.equal(replyClaimsUncommittedRun(first.reply), false);
    assert.match(first.reply, /计划已锁定/);
    assert.match(first.reply, /提交执行/);
    assert.doesNotMatch(first.reply, BANNED);
    const locked = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(locked.status, "locked");
    assert.equal(first.cards.find((c) => c.kind === "plan")?.plan.status, "locked");
    assert.equal(await prisma.job.count({ where: { userId: uid } }), 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.frozenFen, 0);
    assert.equal(wallet.availableFen, 20000);

    const second = await runZhisheng({
      query: "确认",
      userId: uid,
      planId: plan.id,
      conversationId: first.conversationId,
    });
    assert.equal(second.reply, PLAN_UTTERANCE_COPY.locked);
    assert.doesNotMatch(second.reply, BANNED);
    const again = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(again.status, "locked");
    assert.equal(again.id, plan.id);
    assert.equal(await prisma.job.count({ where: { userId: uid } }), 0);
    assert.equal(await prisma.analysisPlan.count({ where: { userId: uid } }), 1);
    await prisma.$disconnect();
  });

  it("locks from the conversation plan card without a focused id", async () => {
    const { createDraftPlan } = await import("../src/lib/hpc/jobs");
    const { runZhisheng } = await import("../src/lib/agent/engine");
    const uid = "u-nl-ctx";
    const { prisma, project } = await seed(uid, "13900002002");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    const conv = await prisma.conversation.create({ data: { userId: uid, projectId: project.id } });
    await prisma.message.create({
      data: {
        conversationId: conv.id,
        role: "assistant",
        content: "已起草计划。",
        payload: JSON.stringify({
          cards: [{ kind: "plan", plan: { id: plan.id, name: "Plot", status: "draft", estimateCredits: "1" } }],
        }),
      },
    });
    for (const query of ["锁定计划", "就按这份计划"]) {
      const fresh = await createDraftPlan({
        userId: uid,
        projectId: project.id,
        pipelineId: "plot-agent-v1",
        sampleCount: 1,
      });
      const turn = await runZhisheng({ query, userId: uid, planId: fresh.id });
      assert.equal(turn.reply, PLAN_UTTERANCE_COPY.locked, query);
      assert.equal((await prisma.analysisPlan.findUniqueOrThrow({ where: { id: fresh.id } })).status, "locked");
    }
    const fromThread = await runZhisheng({ query: "确认计划", userId: uid, conversationId: conv.id });
    assert.equal(fromThread.reply, PLAN_UTTERANCE_COPY.locked);
    assert.equal((await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } })).status, "locked");
    assert.equal(await prisma.job.count({ where: { userId: uid } }), 0);
    await prisma.$disconnect();
  });

  it("does not claim a queue when the model says the job already started", async () => {
    const { runZhisheng } = await import("../src/lib/agent/engine");
    const uid = "u-nl-scrub";
    const { prisma } = await seed(uid, "13900002003");
    process.env.BIOGENIUS_CHAT_LLM = "";
    process.env.DEEPSEEK_API_KEY = "test-key";
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      ({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: "计划已确认并进入执行队列。正在提交分析网关。" } }],
          usage: { total_tokens: 20 },
        }),
      }) as unknown as Response) as typeof globalThis.fetch;
    try {
      const chatted = await runZhisheng({ query: "今天天气如何", userId: uid });
      assert.doesNotMatch(chatted.reply, BANNED);
      assert.equal(replyClaimsUncommittedRun(chatted.reply), false);
      assert.equal(await prisma.job.count({ where: { userId: uid } }), 0);
    } finally {
      globalThis.fetch = realFetch;
      process.env.BIOGENIUS_CHAT_LLM = "0";
      delete process.env.DEEPSEEK_API_KEY;
      await prisma.$disconnect();
    }
  });

  it("spoken start without an HTTP request does not freeze", async () => {
    const { createDraftPlan } = await import("../src/lib/hpc/jobs");
    const { runZhisheng } = await import("../src/lib/agent/engine");
    const uid = "u-nl-early";
    const { prisma, project } = await seed(uid, "13900002004");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    const turned = await runZhisheng({ query: "批准执行", userId: uid, planId: plan.id });
    assert.equal(turned.reply, PLAN_UTTERANCE_COPY.startUnavailable);
    assert.doesNotMatch(turned.reply, BANNED);
    assert.equal((await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } })).status, "draft");
    assert.equal(await prisma.job.count({ where: { userId: uid } }), 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.frozenFen, 0);
    await prisma.$disconnect();
  });

  it("spoken start without a request never freezes; the confirm route still freezes and delivers a commented script", async () => {
    const { createDraftPlan, confirmAndSubmit, syncJob } = await import("../src/lib/hpc/jobs");
    const { runZhisheng } = await import("../src/lib/agent/engine");
    const { jobWorkDir } = await import("../src/lib/files");
    const { readFile } = await import("node:fs/promises");
    const uid = "u-nl-approve";
    const { prisma, project } = await seed(uid, "13900002005");
    const body = "gene\tlog2FoldChange\tpadj\nTp53\t1.2\t0.01\n";
    const rel = `nl-confirm/${uid}/deg.tsv`;
    await mkdir(join(process.cwd(), "blobs", "nl-confirm", uid), { recursive: true });
    await writeFile(join(process.cwd(), "blobs", rel), body);
    const file = await prisma.projectFile.create({
      data: {
        projectId: project.id,
        kind: "table",
        name: "deg.tsv",
        relPath: rel,
        size: BigInt(Buffer.byteLength(body)),
        sha256: createHash("sha256").update(body).digest("hex"),
      },
    });
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
      params: {
        inputFileIds: [file.id],
        plan: { plan: [{ description: "绘制火山图", tools: "plot" }] },
      },
    });
    const locked = await runZhisheng({ query: "就按这份计划", userId: uid, planId: plan.id });
    assert.equal(locked.reply, PLAN_UTTERANCE_COPY.locked);
    assert.equal((await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } })).status, "locked");

    const chatted = await runZhisheng({
      query: "批准",
      userId: uid,
      planId: plan.id,
      conversationId: locked.conversationId,
    });
    assert.equal(chatted.reply, PLAN_UTTERANCE_COPY.startUnavailable);
    assert.doesNotMatch(chatted.reply, BANNED);
    assert.equal((await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } })).status, "locked");
    assert.equal(await prisma.job.count({ where: { userId: uid } }), 0);
    const before = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(before.frozenFen, 0);
    assert.equal(before.availableFen, 20000);

    const again = await runZhisheng({
      query: "批准执行",
      userId: uid,
      planId: plan.id,
      conversationId: locked.conversationId,
    });
    assert.equal(again.reply, PLAN_UTTERANCE_COPY.startUnavailable);
    assert.equal(await prisma.job.count({ where: { userId: uid } }), 0);

    const job = await confirmAndSubmit(plan.id, uid);
    assert.equal((await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } })).status, "confirmed");
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.ok(wallet.frozenFen > 0);
    const ledgers = await prisma.walletLedger.findMany({ where: { userId: uid, kind: "freeze" } });
    assert.equal(ledgers.length, 1);

    const done = await syncJob(job.id);
    assert.equal(done.status, "completed", done.error ?? done.status);
    const outDir = join(jobWorkDir(uid, project.id, job.id), "out");
    const script = await readFile(join(outDir, "code", "analysis.py"), "utf8");
    assert.match(script, /步骤 1：绘制火山图/);
    assert.match(script, /随机种子/);
    assert.match(script, /python3 code\/analysis\.py/);
    assert.equal(script.includes("智生"), false);
    const env = JSON.parse(await readFile(join(outDir, "code", "environment.json"), "utf8")) as { seed: number; rerun: string };
    assert.equal(typeof env.seed, "number");
    assert.equal(env.rerun, "python3 code/analysis.py");
    const steps = await readFile(join(outDir, "results", "analysis_steps.tsv"), "utf8");
    assert.match(steps, /绘制火山图/);
    const svg = await readFile(join(outDir, "volcano.svg"), "utf8");
    assert.equal(svg.includes("智生"), false);
    assert.equal(svg.includes("BioGenius"), false);
    assert.match(svg, /log2 fold change/);
    const plot = await readFile(join(outDir, "code", "plot_figures.py"), "utf8");
    assert.match(plot, /步骤 1/);
    assert.equal(plot.includes("智生"), false);
    const guide = await readFile(join(outDir, "使用说明.md"), "utf8");
    assert.match(guide, /bash code\/run\.sh/);
    assert.match(guide, /requirements\.txt/);
    assert.match(guide, /图注/);
    const report = await readFile(join(outDir, "REPORT.md"), "utf8");
    assert.match(report, /code\/analysis\.py/);
    await prisma.$disconnect();
  });

  it("spoken start without a request on a locked plan stays locked and does not freeze", async () => {
    const { createDraftPlan } = await import("../src/lib/hpc/jobs");
    const { runZhisheng } = await import("../src/lib/agent/engine");
    const uid = "u-nl-nofile";
    const { prisma, project } = await seed(uid, "13900002006");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    await runZhisheng({ query: "确认计划", userId: uid, planId: plan.id });
    const turned = await runZhisheng({ query: "批准", userId: uid, planId: plan.id });
    assert.equal(turned.reply, PLAN_UTTERANCE_COPY.startUnavailable);
    assert.doesNotMatch(turned.reply, BANNED);
    assert.equal(replyClaimsUncommittedRun(turned.reply), false);
    const fresh = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(fresh.status, "locked");
    assert.equal(await prisma.job.count({ where: { userId: uid } }), 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.frozenFen, 0);
    assert.equal(wallet.availableFen, 20000);
    await prisma.$disconnect();
  });

  it("auto-start locks a fresh draft and explains an unconfigured executor without freezing", async () => {
    const { createA1Proposal } = await import("../src/lib/agent/runtime/a1-proposal");
    const { startChatPlan } = await import("../src/lib/agent/chat-autostart");
    const { createUserSession } = await import("../src/lib/auth");
    const uid = "u-autostart";
    const { prisma, project } = await seed(uid, "13900002007");
    const token = await createUserSession(uid);
    const plan = await createA1Proposal({
      userId: uid,
      projectId: project.id,
      pipelineId: "biogenius-v1",
      message: "绘制火山图",
      sampleCount: 1,
      params: { goal: "绘制火山图" },
    });
    const req = new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "x-auth-token": token },
    });
    const outcome = await startChatPlan({ planId: plan.id, userId: uid, req, conversationId: null });
    assert.equal(outcome.ok, false);
    assert.match(outcome.reason ?? "", /执行环境未就绪|提交未成功|提交失败/);
    // A failed start must still pin the reviewed plan rather than leaving a draft
    // the user would have to hunt for on a card.
    assert.equal((await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } })).status, "locked");
    assert.equal(await prisma.job.count({ where: { userId: uid } }), 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.frozenFen, 0);
    await prisma.$disconnect();
  });

  it("a plan flagged confirmed without an execution record is never reported as started", async () => {
    const { createA1Proposal } = await import("../src/lib/agent/runtime/a1-proposal");
    const { startChatPlan } = await import("../src/lib/agent/chat-autostart");
    const { createUserSession } = await import("../src/lib/auth");
    const uid = "u-autostart-ghost";
    const { prisma, project } = await seed(uid, "13900002008");
    const token = await createUserSession(uid);
    const plan = await createA1Proposal({
      userId: uid,
      projectId: project.id,
      pipelineId: "biogenius-v1",
      message: "绘制火山图",
      sampleCount: 1,
      params: { goal: "绘制火山图" },
    });
    // A crash between the plan write and the run write leaves exactly this state.
    await prisma.analysisPlan.update({ where: { id: plan.id }, data: { status: "confirmed" } });
    const req = new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "x-auth-token": token },
    });
    const outcome = await startChatPlan({ planId: plan.id, userId: uid, req, conversationId: null });
    assert.equal(outcome.ok, false);
    assert.match(outcome.reason ?? "", /找不到对应的执行记录/);
    assert.equal(outcome.runId, undefined);
    assert.equal(await prisma.agentRun.count({ where: { planId: plan.id } }), 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.frozenFen, 0);
    await prisma.$disconnect();
  });
});
