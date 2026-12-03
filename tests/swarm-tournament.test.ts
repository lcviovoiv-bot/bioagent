/**
 * S5 — 锦标赛：配对、批评/裁决解析、修订、比较账本与排名。
 *
 * 断言分两层，理由不同：
 *
 *  - 纯函数（配对、解析、计分）不带数据库，验证的是「拒绝编造」的口径：散文不是
 *    批评、空理由不是比较、tie 不是胜、空账本不是 Elo；
 *  - 真实 SQLite 上的 store 与一次完整 pass，验证的是两份表在崩溃/重试之后仍然
 *    自洽：修订不覆盖旧行、同一对不插两行、tally 的行数等于账本行数。
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { removeTempDir } from "./support/temp-cleanup";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const root = mkdtempSync(join(tmpdir(), "swarm-tournament-"));
process.env.DATABASE_URL = `file:${join(root, "test.db").replaceAll("\\", "/")}`;
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.BIOMNI_CHAT_LLM = "0";
process.env.BIOMNI_POLLER_ENABLED = "0";
process.env.SESSION_SECRET = "synthetic-swarm-tournament-test-session";
process.env.BIOMNI_SWARM_MEMBER_BUDGET_FEN = "20";
// 路由的 503 分支必须在没有执行器时触发；别的用例都直接注入假 runner。
delete process.env.BIOMNI_SUBAGENT_RUNNER;

type TournamentModule = typeof import("../src/lib/agent/swarm/tournament");
type StoreModule = typeof import("../src/lib/agent/swarm/tournament-store");
type RunModule = typeof import("../src/lib/agent/swarm/tournament-run");

let prisma: typeof import("../src/lib/db").prisma;
let planPairings: TournamentModule["planPairings"];
let parseCritique: TournamentModule["parseCritique"];
let parseRank: TournamentModule["parseRank"];
let tally: TournamentModule["tally"];
let eloAvailable: TournamentModule["eloAvailable"];
let ledgerSummary: TournamentModule["ledgerSummary"];
let buildCritiquePrompt: TournamentModule["buildCritiquePrompt"];
let buildRankPrompt: TournamentModule["buildRankPrompt"];
let createPrismaTournamentStore: StoreModule["createPrismaTournamentStore"];
let runTournamentPass: RunModule["runTournamentPass"];
let routeGET: typeof import("../src/app/api/agent-runs/[id]/swarm/[swarmId]/tournament/route").GET;
let routePOST: typeof import("../src/app/api/agent-runs/[id]/swarm/[swarmId]/tournament/route").POST;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(join(root, "test.db")).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: process.env,
    stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  ({
    planPairings,
    parseCritique,
    parseRank,
    tally,
    eloAvailable,
    ledgerSummary,
    buildCritiquePrompt,
    buildRankPrompt,
  } = await import("../src/lib/agent/swarm/tournament"));
  ({ createPrismaTournamentStore } = await import("../src/lib/agent/swarm/tournament-store"));
  ({ runTournamentPass } = await import("../src/lib/agent/swarm/tournament-run"));
  ({ GET: routeGET, POST: routePOST } = await import(
    "../src/app/api/agent-runs/[id]/swarm/[swarmId]/tournament/route"
  ));
});

after(async () => {
  await prisma?.$disconnect();
  await removeTempDir(root);
});

const store = () => createPrismaTournamentStore(prisma);

type ComparisonFixture = Parameters<typeof tally>[0][number];

function comparison(overrides: Partial<ComparisonFixture> & { aId: string; bId: string }): ComparisonFixture {
  return {
    id: randomUUID(),
    swarmRunId: "swarm",
    winner: "a",
    rationale: "A 的第 2 段给了对照，B 没有",
    judgeMemberId: null,
    createdAt: new Date(0),
    ...overrides,
  };
}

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
  return { userId: id, projectId: project.id, run, token: await createUserSession(id) };
}

async function swarmFixture() {
  const f = await owner();
  const swarm = await prisma.swarmRun.create({
    data: {
      userId: f.userId,
      projectId: f.projectId,
      parentRunId: f.run.id,
      status: "running",
      goal: "Rank three candidate mechanisms",
      planJson: JSON.stringify({ tasks: [{ name: "propose", kind: "task", count: 3 }] }),
      maxAgents: 6,
      concurrency: 2,
      maxRounds: 3,
      round: 1,
      approvedAt: new Date(),
      startedAt: new Date(),
    },
  });
  return { ...f, swarmId: swarm.id };
}

/* ---------------------------------- 配对 ---------------------------------- */

test("配对是确定性的：同一组 id 两次调用给出同一份对局清单", () => {
  const ids = ["c", "a", "b"];
  const first = planPairings(ids);
  assert.deepEqual(planPairings(["a", "b", "c"]), first, "输入顺序不影响结果");
  assert.deepEqual(planPairings(ids), first);
  assert.equal(first.length, 3);
});

test("n=2 一局、n=3 三局、n=4 六局：每个组合恰好碰一次", () => {
  const pairs = (n: number) =>
    planPairings(Array.from({ length: n }, (_, i) => `idea-${i}`)).map((p) => `${p.a}|${p.b}`);

  assert.deepEqual(pairs(2), ["idea-0|idea-1"]);
  assert.equal(pairs(3).length, 3);
  assert.equal(new Set(pairs(3)).size, 3);

  const four = pairs(4);
  assert.equal(four.length, 6);
  assert.equal(new Set(four).size, 6, "单循环里同一对不能出现两次");

  const five = pairs(5);
  assert.equal(five.length, 10, "n=5 的完整单循环是 C(5,2)=10");
  assert.equal(new Set(five).size, 10);
  assert.ok(five.every((key) => key.split("|")[0] < key.split("|")[1]), "对局方向必须是规范化后的 a < b");
});

test("n=5 奇数规模里轮空不产生自对局", () => {
  const pairs = planPairings(["e", "d", "c", "b", "a"]);
  assert.ok(pairs.every((pair) => pair.a !== pair.b));
  assert.equal(pairs.length, 10);
  assert.equal(planPairings([]).length, 0);
  assert.equal(planPairings(["only"]).length, 0, "一条提案没有对手，不许凭空配一个");
});

/* ---------------------------------- 计分 ---------------------------------- */

test("tie 不计胜：平局只累加 ties", () => {
  const result = tally([
    comparison({ aId: "a", bId: "b", winner: "tie" }),
    comparison({ aId: "a", bId: "c", winner: "a" }),
  ]);
  const byId = new Map(result.entries.map((entry) => [entry.ideaId, entry]));
  assert.deepEqual(byId.get("a"), { ideaId: "a", wins: 1, losses: 0, ties: 1, comparisons: 2 });
  assert.deepEqual(byId.get("b"), { ideaId: "b", wins: 0, losses: 0, ties: 1, comparisons: 1 });
  assert.equal(result.rankedBy, "wins");
});

test("wins 相同时按 ties、最后按 id 排序，且两次结果一致", () => {
  const comparisons = [
    comparison({ aId: "m", bId: "n", winner: "a" }),
    comparison({ aId: "p", bId: "q", winner: "a" }),
  ];
  const first = tally(comparisons).entries.map((entry) => entry.ideaId);
  assert.deepEqual(first, ["m", "p", "n", "q"]);
  assert.deepEqual(tally(comparisons).entries.map((entry) => entry.ideaId), first);

  // 同为 0 胜时，有平局的一方位次靠前；平局数也相同时按 id，仍然不靠随机。
  // z 有一场胜（y vs z 的 winner=b）排在首位；x 与 y 都是 0 胜，x 有 1 平因此在前。
  const withTie = tally([
    comparison({ aId: "x", bId: "z", winner: "tie" }),
    comparison({ aId: "y", bId: "z", winner: "b" }),
  ]);
  assert.deepEqual(withTie.entries.map((entry) => entry.ideaId), ["z", "x", "y"]);
});

test("排名对象里没有任何叫 elo / rating 的字段", () => {
  const result = tally([comparison({ aId: "a", bId: "b", winner: "a" })]);
  assert.deepEqual(Object.keys(result).sort(), ["entries", "rankedBy"]);
  assert.equal(Object.keys(result).includes("elo"), false);
  assert.equal(Object.keys(result).includes("rating"), false);
});

/* ------------------------------ 批评与裁决解析 ------------------------------ */

test("parseCritique 只接受结构化 JSON，散文一律判失败", () => {
  const ok = parseCritique(
    JSON.stringify({
      issues: [{ claim: "缺少阴性对照", severity: "major", evidence: "第 2 段第 1 句" }],
      verdict: "需要补对照",
    }),
  );
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.deepEqual(ok.issues, [{ claim: "缺少阴性对照", severity: "major", evidence: "第 2 段第 1 句" }]);

  // 关键口径：不从散文里抠「像批评的句子」。
  const prose = parseCritique("整体不错，但第二段缺少对照，建议补充。");
  assert.equal(prose.ok, false);
  if (prose.ok) return;
  assert.equal(prose.reason, "not_json");

  const badSeverity = parseCritique(JSON.stringify({ issues: [{ claim: "x", severity: "high", evidence: "第 1 句" }], verdict: "v" }));
  assert.equal(badSeverity.ok, false);
  const noEvidence = parseCritique(JSON.stringify({ issues: [{ claim: "x", severity: "minor", evidence: "" }], verdict: "v" }));
  assert.equal(noEvidence.ok, false);
});

test("parseCritique 容忍模型加一层 JSON 围栏，但围栏外有字仍然失败", () => {
  const fenced = parseCritique('```json\n{"issues":[],"verdict":"无问题"}\n```');
  assert.equal(fenced.ok, true);
  const chatty = parseCritique('好的，结果如下：\n```json\n{"issues":[],"verdict":"无问题"}\n```');
  assert.equal(chatty.ok, false);
});

test("parseRank 拒绝空理由与非法 winner，超长理由截断并标记", () => {
  assert.equal(parseRank(JSON.stringify({ winner: "a", rationale: "  " })).ok, false);
  assert.equal(parseRank(JSON.stringify({ winner: "c", rationale: "因为 A 有对照" })).ok, false);
  assert.equal(parseRank("A 更好，因为第二段有对照").ok, false);

  const long = "因".repeat(600);
  const truncated = parseRank(JSON.stringify({ winner: "b", rationale: long }));
  assert.equal(truncated.ok, true);
  if (!truncated.ok) return;
  assert.equal(truncated.winner, "b");
  assert.equal(Array.from(truncated.rationale).length, 500);
  assert.equal(truncated.truncated, true);

  const tie = parseRank(JSON.stringify({ winner: "tie", rationale: "两份都缺对照" }));
  assert.equal(tie.ok, true);
});

/* ------------------------------ 账本与 Elo 准入 ----------------------------- */

test("空账本不能叫 Elo；有账本但有一条空理由仍然不能", () => {
  assert.equal(eloAvailable([]), false);
  assert.equal(eloAvailable([comparison({ aId: "a", bId: "b", rationale: "   " })]), false);
  assert.equal(
    eloAvailable([
      comparison({ aId: "a", bId: "b", rationale: "A 有对照" }),
      comparison({ aId: "a", bId: "c", rationale: "   " }),
    ]),
    false,
  );
  assert.equal(eloAvailable([comparison({ aId: "a", bId: "b", rationale: "A 有对照" })]), true);
});

test("ledgerSummary 统计比较次数、带理由次数与覆盖的提案数", () => {
  const summary = ledgerSummary([
    comparison({ aId: "a", bId: "b", rationale: "A 有对照" }),
    comparison({ aId: "a", bId: "c", rationale: "  " }),
    comparison({ aId: "b", bId: "c", rationale: "C 更具体" }),
  ]);
  assert.deepEqual(summary, { count: 3, withRationale: 2, ideasCovered: 3 });
});

/* --------------------------------- 提示词 --------------------------------- */

test("批评提示词要求指向具体句子，裁决提示词禁止引入外部证据", () => {
  const critique = buildCritiquePrompt({ id: "i1", revision: 1, text: "假说：COL1A1 在骨中高表达。" }, [
    { id: "i2", revision: 1, text: "假说：另一条路径。" },
  ]);
  assert.match(critique, /evidence 必须引用提案里的具体句子/);
  assert.match(critique, /只输出一个 JSON 对象/);

  const rank = buildRankPrompt({ id: "i1", revision: 1, text: "A 文" }, { id: "i2", revision: 1, text: "B 文" });
  assert.match(rank, /不得引入提案里没有的证据/);
  assert.match(rank, /"winner":"a\|b\|tie"/);
});

/* --------------------------------- 存储层 --------------------------------- */

test("修订生成新行：revision+1、parentIdeaId 指向旧行，旧行正文不动", async () => {
  const { swarmId } = await swarmFixture();
  const [original] = await store().createIdeas({ swarmId, round: 1, ideas: [{ text: "原始提案正文" }] });

  const revised = await store().reviseIdea({ swarmId, ideaId: original.id, text: "原始提案正文\n\n【修订要求】补对照" });
  assert.ok(revised);
  if (!revised) return;
  assert.equal(revised.revision, 2);
  assert.equal(revised.parentIdeaId, original.id);
  assert.equal(revised.round, original.round);

  const rows = await store().listIdeas(swarmId);
  assert.equal(rows.length, 2);
  const old = rows.find((row) => row.id === original.id);
  assert.equal(old?.text, "原始提案正文", "旧行内容必须原样保留，否则历史批评失去引用对象");
  assert.equal(old?.status, "revised");
  assert.equal(rows.find((row) => row.id === revised.id)?.status, "open");
});

test("addComparison 幂等：同一对插两次只有一行，反向调用也算同一对", async () => {
  const { swarmId } = await swarmFixture();
  const [first, second] = await store().createIdeas({ swarmId, round: 1, ideas: [{ text: "甲" }, { text: "乙" }] });
  const [aId, bId] = [first.id, second.id].sort();

  const before = await store().addComparison({ swarmId, aId, bId, winner: "a", rationale: "甲有对照" });
  const again = await store().addComparison({ swarmId, aId, bId, winner: "b", rationale: "改判也不新增" });
  assert.equal(before.created, true);
  assert.equal(again.created, false);
  assert.equal(again.comparison.id, before.comparison.id);

  const flipped = await store().addComparison({ swarmId, aId: bId, bId: aId, winner: "b", rationale: "反向着写" });
  assert.equal(flipped.created, false);
  assert.equal(flipped.comparison.id, before.comparison.id);
  assert.equal(await prisma.swarmComparison.count({ where: { swarmRunId: swarmId } }), 1);
});

test("markIdeaStatus 只作用于本 swarm 的提案", async () => {
  const mine = await swarmFixture();
  const other = await swarmFixture();
  const [idea] = await store().createIdeas({ swarmId: mine.swarmId, round: 1, ideas: [{ text: "提案" }] });

  assert.equal(await store().markIdeaStatus(other.swarmId, idea.id, "dropped"), false);
  assert.equal(await store().markIdeaStatus(mine.swarmId, idea.id, "dropped"), true);
  assert.equal((await store().listIdeas(mine.swarmId, { status: "dropped" })).length, 1);
});

/* --------------------------------- 完整 pass ------------------------------- */

/** 假 runner：按 role 分支，只验证「编排把 prompt 送到了正确的一步」。 */
function tournamentRunner(mode: { critique: "revise" | "pass" | "fail"; judge: "ok" | "fail" | "prose" }) {
  return async (input: { member: { role: string; nodeName: string }; prompt: string }) => {
    if (input.member.role === "critic") {
      if (mode.critique === "fail") return { ok: false as const, errorCode: "provider_error", error: "synthetic" };
      if (mode.critique === "pass") {
        return { ok: true as const, text: JSON.stringify({ issues: [], verdict: "通过" }) };
      }
      return {
        ok: true as const,
        text: JSON.stringify({
          issues: [{ claim: "缺少对照", severity: "major", evidence: "第 1 段第 1 句" }],
          verdict: "需要补对照",
        }),
      };
    }
    if (mode.judge === "fail") return { ok: false as const, errorCode: "provider_error", error: "synthetic" };
    if (mode.judge === "prose") return { ok: true as const, text: "A 明显更好。" };
    return { ok: true as const, text: JSON.stringify({ winner: "a", rationale: "A 给了对照，B 没有" }) };
  };
}

test("一次完整 pass：修订落库、比较落账，tally 与账本行数一致", async () => {
  const { swarmId, userId } = await swarmFixture();
  const result = await runTournamentPass(
    { store: store(), runner: tournamentRunner({ critique: "revise", judge: "ok" }) },
    {
      swarmId,
      userId,
      proposals: [{ text: "假说一：COL1A1 在骨中高表达。" }, { text: "假说二：WNT 通路激活。" }, { text: "假说三：炎症先于纤维化。" }],
    },
  );

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.notExperimentallyValidated, true);
  assert.equal(result.revised.length, 3, "每条 major 批评都产生一版修订");
  assert.ok(result.revised.every((idea) => idea.revision === 2 && idea.parentIdeaId !== null));

  const rows = await prisma.swarmIdea.findMany({ where: { swarmRunId: swarmId } });
  assert.equal(rows.length, 6, "3 条原始 + 3 条修订，旧行不许被覆盖");
  assert.equal(rows.filter((row) => row.status === "revised").length, 3);

  assert.equal(result.skippedPairs.length, 0);
  assert.equal(result.comparisons.length, 3, "3 条改后提案的单循环是 3 局");
  assert.equal(await prisma.swarmComparison.count({ where: { swarmRunId: swarmId } }), 3);

  const wins = result.tally.entries.reduce((sum, entry) => sum + entry.wins, 0);
  assert.equal(wins, 3);
  assert.equal(result.eloAvailable, true);
  assert.equal(result.calls, 6, "3 次批评 + 3 次裁决");
});

test("裁决全部失败：pairs 进 skipped、账本为空、Elo 关闭，不拿散文凑一场比较", async () => {
  const { swarmId, userId } = await swarmFixture();
  const result = await runTournamentPass(
    { store: store(), runner: tournamentRunner({ critique: "pass", judge: "fail" }) },
    { swarmId, userId, proposals: [{ text: "甲" }, { text: "乙" }, { text: "丙" }] },
  );

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.comparisons.length, 0);
  assert.deepEqual(result.tally.entries, []);
  assert.equal(result.eloAvailable, false);
  assert.equal(result.skippedPairs.length, 3);
  assert.ok(result.skippedPairs.every((pair) => pair.reason === "judge_provider_error"));
  assert.equal(await prisma.swarmComparison.count({ where: { swarmRunId: swarmId } }), 0);
});

test("裁决回散文按解析失败处理，而不是从文字里猜一个胜者", async () => {
  const { swarmId, userId } = await swarmFixture();
  const result = await runTournamentPass(
    { store: store(), runner: tournamentRunner({ critique: "pass", judge: "prose" }) },
    { swarmId, userId, proposals: [{ text: "甲" }, { text: "乙" }] },
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.comparisons.length, 0);
  assert.deepEqual(result.skippedPairs.map((pair) => pair.reason), ["rank_not_json"]);
  assert.equal(result.eloAvailable, false);
});

test("批评全部失败仍然可以裁决，失败原因逐条记录而不是静默吞掉", async () => {
  const { swarmId, userId } = await swarmFixture();
  // 没有提案就不会有对局；这里先放入两条，再让批评失败，验证 pass 继续走到裁决。
  await store().createIdeas({ swarmId, round: 1, ideas: [{ text: "甲" }, { text: "乙" }] });
  const result = await runTournamentPass(
    { store: store(), runner: tournamentRunner({ critique: "fail", judge: "ok" }) },
    { swarmId, userId },
  );

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.skippedCritiques.length, 2);
  assert.ok(result.skippedCritiques.every((item) => item.reason === "provider_error"));
  assert.equal(result.comparisons.length, 1);
  assert.equal(result.eloAvailable, true);
});

test("没有执行器时 pass 拒绝运行，一个字也不写", async () => {
  const { swarmId, userId } = await swarmFixture();
  const result = await runTournamentPass({ store: store(), runner: null }, { swarmId, userId, proposals: [{ text: "甲" }] });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.status, 503);
  assert.equal(result.code, "runner_unavailable");
  assert.equal(await prisma.swarmIdea.count({ where: { swarmRunId: swarmId } }), 0);
});

/* ---------------------------------- 路由 ---------------------------------- */

test("路由在没有执行器时 503 fail-closed，且不写入任何提案", async () => {
  const { run, token, swarmId } = await swarmFixture();
  const res = await routePOST(
    new Request(`http://localhost/api/agent-runs/${run.id}/swarm/${swarmId}/tournament`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ proposals: ["这条提案不该被写入"] }),
    }),
    { params: Promise.resolve({ id: run.id, swarmId }) },
  );
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "runner_unavailable");
  assert.equal(await prisma.swarmIdea.count({ where: { swarmRunId: swarmId } }), 0);
});

/**
 * 开关关闭时锦标赛 POST 必须 403，且**先于**执行器检查。
 *
 * 这道闸是补的：S6 落地时只看到 plan/approve/pump/steer 四条路由，锦标赛路由是
 * S5 在另一个工作树里同批新建的，S6 看不到它。它调模型花钱，属于写路径。
 *
 * 顺带锁住顺序：关闭时拿到的必须是 403 `swarm_disabled`，而不是 503
 * `runner_unavailable`——否则用户会去查执行器配置，而真正的原因是他自己关了开关。
 * 显式带上 `bioagent.agent_swarm=0` 是因为测试模式（`BIOMNI_TEST_MODE=1`）下
 * 没有偏好 cookie 的请求被视为开启。
 */
test("开关关闭时锦标赛 POST 403，且不写入提案、不报执行器缺失", async () => {
  const { run, token, swarmId } = await swarmFixture();
  // 关闭态现在是部署级旗标 `agent-swarm`（A04 删掉 cookie `bioagent.agent_swarm`）。
  const previousFlags = process.env.BIOMNI_FEATURE_FLAGS;
  process.env.BIOMNI_FEATURE_FLAGS = JSON.stringify({ "agent-swarm": false });
  try {
    const res = await routePOST(
      new Request(`http://localhost/api/agent-runs/${run.id}/swarm/${swarmId}/tournament`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ proposals: ["关闭时不该落库的提案"] }),
      }),
      { params: Promise.resolve({ id: run.id, swarmId }) },
    );
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, "swarm_disabled");
    assert.equal(await prisma.swarmIdea.count({ where: { swarmRunId: swarmId } }), 0);
  } finally {
    if (previousFlags === undefined) delete process.env.BIOMNI_FEATURE_FLAGS;
    else process.env.BIOMNI_FEATURE_FLAGS = previousFlags;
  }
});

test("归属不符的 swarm 在 GET 与 POST 上都是 404", async () => {
  const mine = await swarmFixture();
  const other = await owner();

  const get = await routeGET(
    new Request(`http://localhost/api/agent-runs/${other.run.id}/swarm/${mine.swarmId}/tournament`, {
      headers: { authorization: `Bearer ${mine.token}` },
    }),
    { params: Promise.resolve({ id: other.run.id, swarmId: mine.swarmId }) },
  );
  assert.equal(get.status, 404);

  const post = await routePOST(
    new Request(`http://localhost/api/agent-runs/${other.run.id}/swarm/${mine.swarmId}/tournament`, {
      method: "POST",
      headers: { authorization: `Bearer ${mine.token}`, "content-type": "application/json" },
      body: "{}",
    }),
    { params: Promise.resolve({ id: other.run.id, swarmId: mine.swarmId }) },
  );
  assert.equal(post.status, 404);
});

test("从未跑过的 swarm，GET 返回空数组而不是 404", async () => {
  const { run, token, swarmId } = await swarmFixture();
  const res = await routeGET(
    new Request(`http://localhost/api/agent-runs/${run.id}/swarm/${swarmId}/tournament`, {
      headers: { authorization: `Bearer ${token}` },
    }),
    { params: Promise.resolve({ id: run.id, swarmId }) },
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    ideas: unknown[];
    comparisons: unknown[];
    ledger: { count: number };
    eloAvailable: boolean;
    notExperimentallyValidated: boolean;
    tally: { rankedBy: string; entries: unknown[] };
  };
  assert.deepEqual(body.ideas, []);
  assert.deepEqual(body.comparisons, []);
  assert.equal(body.ledger.count, 0);
  assert.equal(body.tally.rankedBy, "wins");
  assert.deepEqual(body.tally.entries, []);
  assert.equal(body.eloAvailable, false);
  assert.equal(body.notExperimentallyValidated, true);
});
