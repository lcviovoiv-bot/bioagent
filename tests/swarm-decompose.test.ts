/**
 * S8 — `lead.decompose`：目标 → 计划。
 *
 * 断言的重点不是「能解析出一份计划」（那是最容易写对的部分），而是**拒绝的姿态**：
 * 一个字段不合 schema、一个引用指向不存在的节点、有效 agent 数超上限，都必须整份作废，
 * 不许「修一修再放行」。所以这里大量用例断言的是 `ok === false` 且 **没有** plan 返回——
 * 一份被悄悄补全的计划，代价要到派发时才付（`under` 悬空少建一半成员、`count` 写错多花十倍预算）。
 *
 * 路由层用真实 SQLite：503 必须在调用模型之前发生，403 必须在 503 之前，
 * 422 必须在花任何一次调用之前。这些顺序是错的就会误导运维去查错的地方。
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { removeTempDir } from "./support/temp-cleanup";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const root = mkdtempSync(join(tmpdir(), "swarm-decompose-"));
process.env.DATABASE_URL = `file:${join(root, "test.db").replaceAll("\\", "/")}`;
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.BIOMNI_CHAT_LLM = "0";
process.env.BIOMNI_POLLER_ENABLED = "0";
process.env.SESSION_SECRET = "synthetic-swarm-decompose-test-session";
// 503 分支要在没有执行器时触发；成功路径在 decomposeSwarm 层直接注入假 planner。
delete process.env.BIOMNI_SUBAGENT_RUNNER;

type DecomposeModule = typeof import("../src/lib/agent/swarm/decompose");

let prisma: typeof import("../src/lib/db").prisma;
let buildDecomposePrompt: DecomposeModule["buildDecomposePrompt"];
let parseDecomposeOutput: DecomposeModule["parseDecomposeOutput"];
let decomposeSwarm: DecomposeModule["decomposeSwarm"];
let routePOST: typeof import("../src/app/api/agent-runs/[id]/swarm/decompose/route").POST;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(join(root, "test.db")).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: process.env,
    stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  ({ buildDecomposePrompt, parseDecomposeOutput, decomposeSwarm } = await import("../src/lib/agent/swarm/decompose"));
  ({ POST: routePOST } = await import("../src/app/api/agent-runs/[id]/swarm/decompose/route"));
});

after(async () => {
  await prisma?.$disconnect();
  await removeTempDir(root);
});

/** 有效 agent = 2 + 2×2 = 6：用来验证「沿 under 链相乘」在本模块也没有走偏。 */
const validPlan = {
  tasks: [
    { name: "split", kind: "step", count: 1, note: "把目标拆成两个可独立验证的子问题" },
    { name: "probe", kind: "task", under: "split", count: 2, note: "两条互斥的技术路线，各跑一次" },
    { name: "refine", kind: "task", under: "probe", count: 2, note: "每条路线各要两个样本才能比" },
  ],
  repeat_if: "macro_rmse > 0.7",
};

const limits = { maxAgents: 6, maxRounds: 3 };

function parse(plan: unknown, overrides: Partial<typeof limits> = {}) {
  return parseDecomposeOutput(JSON.stringify(plan), { ...limits, ...overrides });
}

/* --------------------------------- 提示词 --------------------------------- */

test("提示词里同时写清目标、两个上限与每个必需字段名", () => {
  const prompt = buildDecomposePrompt({
    goal: "找出 AD 中最可成药的新靶点",
    scope: { disease: "Alzheimer" },
    maxAgents: 12,
    maxRounds: 2,
    hints: ["只看东亚队列"],
  });
  assert.match(prompt, /找出 AD 中最可成药的新靶点/);
  assert.match(prompt, /Alzheimer/);
  assert.match(prompt, /agent 上限：12/);
  assert.match(prompt, /轮数上限：2/);
  assert.match(prompt, /只看东亚队列/);
  // 示例里少一个字段名，模型就会稳定地写成 schema_invalid。
  for (const field of ["tasks", "name", "kind", "role", "note", "output", "stage", "builds_on", "under", "count", "next", "repeat_if"]) {
    assert.ok(prompt.includes(`"${field}"`), `提示词示例缺少字段 ${field}`);
  }
  // 散文 repeat_if 是已知坑，必须在提示词里点名，而不是指望模型自己发现。
  assert.match(prompt, /可机械求值/);
});

/* --------------------------------- 解析 ---------------------------------- */

test("裸 JSON 与围栏 JSON 都能解析，有效 agent 数与 sizeSwarm 口径一致", () => {
  const bare = parse(validPlan);
  assert.equal(bare.ok, true);
  assert.equal(bare.ok && bare.effectiveAgents, 6);
  assert.equal(bare.ok && bare.declaredNodes, 3);
  assert.equal(bare.ok && bare.repeatIfEvaluable, true, "<指标> <比较符> <数值> 是可求值的");

  const fenced = parseDecomposeOutput("```json\n" + JSON.stringify(validPlan) + "\n```", limits);
  assert.equal(fenced.ok, true);
  assert.equal(fenced.ok && fenced.effectiveAgents, 6);
});

test("散文不是计划：not_json，且不返回任何 plan", () => {
  const result = parseDecomposeOutput("我建议先拆成三步，然后并行验证。", limits);
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.code, "not_json");
  assert.equal("plan" in result, false);
});

test("kind 非法时 schema_invalid，不猜成 task", () => {
  const bad = { tasks: [{ name: "a", kind: "agent", count: 1 }] };
  const result = parse(bad);
  assert.equal(!result.ok && result.code, "schema_invalid");
  assert.equal("plan" in result, false);
});

test("count 为 0 或超过单节点上限都是 schema_invalid", () => {
  const zero = parse({ tasks: [{ name: "a", count: 0 }] });
  assert.equal(!zero.ok && zero.code, "schema_invalid");
  const tooMany = parse({ tasks: [{ name: "a", count: 1001 }] });
  assert.equal(!tooMany.ok && tooMany.code, "schema_invalid");
});

test("builds_on 指向不存在的节点是 unknown_reference（和 schema 错分开报）", () => {
  const result = parse({ tasks: [{ name: "a", kind: "task", count: 1, builds_on: ["ghost"] }] });
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.code, "unknown_reference");
  // 报错要带节点名：只说「引用不存在的节点」无法定位是哪一条。
  assert.match(!result.ok ? result.detail : "", /ghost/);
});

test("有效 agent 超上限时 agents_over_cap，并报出实际数字", () => {
  const big = { tasks: [{ name: "a", kind: "task", count: 4 }, { name: "b", kind: "task", under: "a", count: 2 }] };
  const result = parse(big, { maxAgents: 6 });
  assert.equal(!result.ok && result.code, "agents_over_cap");
  assert.match((result as { detail: string }).detail, /12/);
});

test("轮数上限越界时 rounds_out_of_range，先于任何解析", () => {
  assert.equal((parse(validPlan, { maxRounds: 0 }) as { code: string }).code, "rounds_out_of_range");
  assert.equal((parse(validPlan, { maxRounds: 99 }) as { code: string }).code, "rounds_out_of_range");
});

test("一个字段非法就整份作废：不会返回「修好」的计划", () => {
  const halfBad = {
    tasks: [
      { name: "ok", kind: "task", count: 1, note: "合法节点" },
      { name: "bad", kind: "task", count: 1, unknown_field: "多出来的字段" },
    ],
  };
  const result = parse(halfBad);
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.code, "schema_invalid");
  assert.equal("plan" in result, false, "失败结果里不许夹带一份被裁剪过的计划");
});

test("散文 repeat_if 解析成功但标记为不可求值——这是批准卡要看的信号", () => {
  const prose = parse({ tasks: [{ name: "a", kind: "task", count: 1 }], repeat_if: "如果效果不好就再试一轮" });
  assert.equal(prose.ok, true);
  assert.equal(prose.ok && prose.repeatIfEvaluable, false);
  assert.equal(prose.ok && prose.repeatIf, "如果效果不好就再试一轮", "原文要留住，不能被丢掉");
});

/* ------------------------------- 编排一步 -------------------------------- */

test("没有执行器时 503，且一次模型调用都不发", async () => {
  const result = await decomposeSwarm(
    { planner: null, budgetFen: 50 },
    { goal: "找出可成药靶点", maxAgents: 6, maxRounds: 3 },
  );
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.status, 503);
  assert.equal(!result.ok && result.code, "runner_unavailable");
});

test("模型调用失败是 502，不是「解析失败」", async () => {
  const result = await decomposeSwarm(
    { planner: async () => ({ ok: false, errorCode: "upstream_402" }), budgetFen: 50 },
    { goal: "找出可成药靶点", maxAgents: 6, maxRounds: 3 },
  );
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.status, 502);
  assert.equal(!result.ok && result.code, "decompose_failed");
  assert.equal(!result.ok && result.detail, "upstream_402");
});

test("假 planner 返回合法计划时，产出形状与建计划接口对齐", async () => {
  let seen = "";
  const result = await decomposeSwarm(
    {
      planner: async ({ prompt, budgetFen }) => {
        seen = `${prompt.length}:${budgetFen}`;
        return { ok: true, text: JSON.stringify(validPlan) };
      },
      budgetFen: 50,
    },
    { goal: "找出可成药靶点", maxAgents: 6, maxRounds: 3 },
  );
  assert.equal(result.ok, true);
  assert.equal(result.ok && result.effectiveAgents, 6);
  assert.equal(result.ok && result.declaredNodes, 3);
  assert.equal(result.ok && result.repeatIfEvaluable, true);
  assert.ok(seen.endsWith(":50"), "预算要真的传给模型调用，不能只在参数表里挂着");
});

/* ---------------------------------- 路由 ---------------------------------- */

async function owner() {
  const id = randomUUID();
  await prisma.user.create({ data: { id, phone: id, nickname: "synthetic", orgName: "test" } });
  const project = await prisma.project.create({ data: { userId: id, name: "synthetic" } });
  const run = await prisma.agentRun.create({
    data: {
      userId: id,
      projectId: project.id,
      status: "completed",
      engineVersion: "synthetic-test",
      idempotencyKey: randomUUID(),
      inputHash: "0".repeat(64),
    },
  });
  const { createUserSession } = await import("../src/lib/auth");
  return { userId: id, run, token: await createUserSession(id) };
}

function call(runId: string, token: string, body: unknown, extraHeaders: Record<string, string> = {}) {
  return routePOST(
    new Request(`http://localhost/api/agent-runs/${runId}/swarm/decompose`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...extraHeaders },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: runId }) },
  );
}

test("开关关闭时 403 swarm_disabled（且先于执行器检查）", async () => {
  const f = await owner();
  // A04 把判定依据从 cookie `bioagent.agent_swarm` 换成部署级旗标 `agent-swarm`
  // （INV-02 E1-1 全仓取证：那个 cookie 名在商业版里 0 命中）。所以这里配的是
  // `BIOMNI_FEATURE_FLAGS`，而不是再带一个已经失效的 cookie —— 带 cookie 的写法
  // 在新口径下是"没配旗标"，会被测试模式放行，测不到 403。
  const previous = process.env.BIOMNI_FEATURE_FLAGS;
  process.env.BIOMNI_FEATURE_FLAGS = JSON.stringify({ "agent-swarm": false });
  try {
    const res = await call(f.run.id, f.token, { goal: "找出可成药靶点" });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, "swarm_disabled");
  } finally {
    if (previous === undefined) delete process.env.BIOMNI_FEATURE_FLAGS;
    else process.env.BIOMNI_FEATURE_FLAGS = previous;
  }
});

test("goal 为空是 400，不是让模型去猜", async () => {
  const f = await owner();
  const res = await call(f.run.id, f.token, { goal: "   " });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "goal_required");
});

test("maxAgents 超过部署上限时 422，且不花一次调用", async () => {
  const f = await owner();
  const res = await call(f.run.id, f.token, { goal: "找出可成药靶点", maxAgents: 10_000 });
  assert.equal(res.status, 422);
  const body = await res.json();
  assert.equal(body.error, "agents_over_cap");
  assert.equal(typeof body.cap, "number");
});

test("没有执行器时 503 runner_unavailable（合法请求体也不放行）", async () => {
  const f = await owner();
  const res = await call(f.run.id, f.token, { goal: "找出可成药靶点" });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "runner_unavailable");
});

test("别人的 run 是 404；未结束的 run 是 409", async () => {
  const mine = await owner();
  const other = await owner();
  const notFound = await call(other.run.id, mine.token, { goal: "找出可成药靶点" });
  assert.equal(notFound.status, 404);

  const live = await prisma.agentRun.create({
    data: {
      userId: mine.userId,
      projectId: mine.run.projectId,
      status: "running",
      engineVersion: "synthetic-test",
      idempotencyKey: randomUUID(),
      inputHash: "1".repeat(64),
    },
  });
  const res = await call(live.id, mine.token, { goal: "找出可成药靶点" });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, "run_not_terminal");
});
