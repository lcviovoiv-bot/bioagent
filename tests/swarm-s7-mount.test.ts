/**
 * S7 — 把 swarm 挂进对话流的那条链。
 *
 * 这一批只在**客户端**加东西（计划卡 / 面板 / 接线），所以测试也落在纯函数与源码
 * 合同层，沿用 `tests/swarm-ui-contract.test.ts` 的范式（本项目没有 DOM 快照基建）：
 *
 *   1. 三层闸（旗标 / 套餐 / 偏好）给出三种**互不相同**的原因，不能只把按钮灰掉；
 *   2. decompose 五个解析错误码各有文案，且 403 `swarm_disabled` 不能显示成
 *      「执行器不可用」；
 *   3. 批准动作的请求顺序必须是 `plan` → `approve`；
 *   4. 计划预览阶段（批准前）不发任何写请求 —— 用假 fetch 计数，并额外用源码断言
 *      锁住「渲染路径里没有 fetch」；
 *   5. `repeatIfEvaluable=false` 时「只会跑一轮」的文案必须存在且被卡片使用；
 *   6. Results 面板的覆盖 N/M 与失败成员来自 `report`/成员视图；
 *   7. 新面板 `swarm` 真的进了布局键表与 i18n。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MESSAGES, LOCALES } from "../src/lib/i18n/messages";
import { LAYOUT_PANELS } from "../src/components/workbench/biomni/overlays";
import {
  DEFAULT_PANEL_VISIBILITY,
  LAYOUT_PANEL_ORDER,
  parsePanelVisibility,
} from "../src/lib/workbench/layout-prefs";
import type { SwarmPlan } from "../src/lib/agent/swarm/plan";
import type { SwarmMemberView } from "../src/lib/agent/swarm/ui";
import { summariseSwarm } from "../src/lib/agent/swarm/ui";
import {
  createAndApproveSwarm,
  decomposeFailureKey,
  newestTerminalRun,
  nextPollDelay,
  POLL_BASE_MS,
  POLL_MAX_MS,
  swarmProgressKey,
  swarmUiGate,
  type SwarmFetch,
} from "../src/lib/agent/swarm/flow";

const read = (path: string) => readFileSync(path, "utf8");

const PLAN = {
  tasks: [
    { name: "拆解目标", kind: "step", count: 1 },
    { name: "并行验证", kind: "task", under: "拆解目标", count: 3, builds_on: ["拆解目标"] },
  ],
} as unknown as SwarmPlan;

const zh = MESSAGES.zh as unknown as Record<string, string>;
const en = MESSAGES.en as unknown as Record<string, string>;

/* ---------------------------------------------------------------- *
 * 三层闸
 * ---------------------------------------------------------------- */

test("三层闸：旗标 / 免费档 / 偏好给出三种不同的话", () => {
  const flag = swarmUiGate({ flagOn: false, plan: "pro", prefOn: true });
  const free = swarmUiGate({ flagOn: true, plan: "free", prefOn: true });
  const pref = swarmUiGate({ flagOn: true, plan: "pro", prefOn: false });
  assert.equal(flag.ok, false);
  assert.equal(free.ok, false);
  assert.equal(pref.ok, false);
  if (flag.ok || free.ok || pref.ok) return;
  const keys = [flag.messageKey, free.messageKey, pref.messageKey];
  assert.deepEqual(keys, ["swarm.flow.gateFlag", "swarm.flow.gateFree", "swarm.flow.gatePref"]);
  assert.equal(new Set(keys).size, 3);
  for (const key of keys) {
    assert.ok(zh[key]?.trim().length, `zh 缺 ${key}`);
    assert.ok(en[key]?.trim().length, `en 缺 ${key}`);
  }
  // 免费档必须明确说「升级/Pro」，不能只是「不可用」。
  assert.match(zh["swarm.flow.gateFree"], /免费|升级/);
});

test("三层闸：三层都通过才 ok；旗标先于套餐判定", () => {
  assert.deepEqual(swarmUiGate({ flagOn: true, plan: "pro", prefOn: true }), { ok: true });
  const both = swarmUiGate({ flagOn: false, plan: "free", prefOn: false });
  assert.equal(both.ok, false);
  if (!both.ok) assert.equal(both.reason, "flag_off", "部署没开时不能先怪用户没升级");
});

/* ---------------------------------------------------------------- *
 * decompose 错误码
 * ---------------------------------------------------------------- */

test("五个解析错误码各有独立文案；403 与 503 不是同一句话", () => {
  const codes = ["not_json", "schema_invalid", "unknown_reference", "agents_over_cap", "rounds_out_of_range"];
  const keys = codes.map((code) => decomposeFailureKey({ status: 422, code }));
  assert.equal(new Set(keys).size, codes.length, "五个码不能共用一条文案");
  for (const key of keys) {
    assert.ok(zh[key]?.trim().length, `zh 缺 ${key}`);
    assert.ok(en[key]?.trim().length, `en 缺 ${key}`);
  }

  const disabled = decomposeFailureKey({ status: 403, code: "swarm_disabled" });
  const runner = decomposeFailureKey({ status: 503, code: "decompose_unavailable" });
  assert.equal(disabled, "swarm.flow.disabled");
  assert.equal(runner, "swarm.flow.runnerUnavailable");
  assert.notEqual(disabled, runner);
  assert.match(zh["swarm.flow.disabled"], /开关/);
  assert.doesNotMatch(zh["swarm.flow.disabled"], /执行器/);
  assert.match(zh["swarm.flow.runnerUnavailable"], /执行器/);
});

test("未知错误码回落成带原文的通用文案", () => {
  assert.equal(decomposeFailureKey({ status: 500, code: "weird_thing" }), "swarm.flow.decomposeFailed");
  assert.match(zh["swarm.flow.decomposeFailed"], /\{code\}/);
});

/* ---------------------------------------------------------------- *
 * 父 run 的选择
 * ---------------------------------------------------------------- */

test("父 run 只取终态里最新的一条，跳过还在跑的", () => {
  const runs = [
    { id: "live", status: "running", createdAt: "2026-11-26T10:00:00Z" },
    { id: "old", status: "completed", createdAt: "2026-11-25T10:00:00Z" },
    { id: "new", status: "failed", createdAt: "2026-11-26T09:00:00Z" },
  ];
  assert.equal(newestTerminalRun(runs)?.id, "new");
  assert.equal(newestTerminalRun([]), null);
  assert.equal(newestTerminalRun([runs[0]]), null, "只有活着的 run 时不能拿它当父 run");
});

/* ---------------------------------------------------------------- *
 * plan → approve
 * ---------------------------------------------------------------- */

function recorder(responses: Record<string, { status: number; body: unknown }>) {
  const calls: { url: string; body: unknown; headers: Headers }[] = [];
  const fetchImpl: SwarmFetch = async (url, init) => {
    const path = url.split("/swarm/")[1] ?? url;
    calls.push({
      url,
      body: init?.body ? JSON.parse(String(init.body)) : null,
      headers: new Headers(init?.headers),
    });
    const spec = responses[path] ?? { status: 500, body: { error: "unexpected" } };
    return new Response(JSON.stringify(spec.body), { status: spec.status, headers: { "content-type": "application/json" } });
  };
  return { calls, fetchImpl };
}

test("批准：先 POST plan 再 POST approve，approve 用的是 plan 返回的 revision", async () => {
  const { calls, fetchImpl } = recorder({
    plan: { status: 201, body: { swarm: { id: "sw_1", planRevision: 1 }, repeatIfEvaluable: false } },
    "sw_1/approve": { status: 200, body: { swarm: { id: "sw_1", status: "running" } } },
  });
  const result = await createAndApproveSwarm({
    runId: "run_1",
    goal: "并行验证三个假设",
    plan: PLAN,
    maxAgents: 3,
    maxRounds: 1,
    fetchImpl,
  });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /\/swarm\/plan$/);
  assert.match(calls[1].url, /\/swarm\/sw_1\/approve$/);
  assert.deepEqual(calls[1].body, { planRevision: 1, maxAgents: 3, maxRounds: 1 });
  // 批准前只有 decompose 一次，绝不出现 approve（顺序反过来会 404）。
  if (result.ok) {
    assert.equal(result.swarmId, "sw_1");
    assert.equal(result.repeatIfEvaluable, false);
  }
});

test("plan 失败时不发 approve，也不伪造 swarmId", async () => {
  const { calls, fetchImpl } = recorder({
    plan: { status: 409, body: { error: "swarm_already_open" } },
  });
  const result = await createAndApproveSwarm({
    runId: "run_1",
    goal: "g",
    plan: PLAN,
    maxAgents: 3,
    maxRounds: 1,
    fetchImpl,
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.failure.stage, "plan");
    assert.equal(result.failure.code, "swarm_already_open");
  }
  assert.equal(calls.length, 1, "plan 失败后不能再发 approve");
});

test("approve 失败保留 plan 的产物，让用户改数字重试而不是重新生成计划", async () => {
  const { calls, fetchImpl } = recorder({
    plan: { status: 201, body: { swarm: { id: "sw_2", planRevision: 1 } } },
    "sw_2/approve": { status: 409, body: { error: "agents_over_cap" } },
  });
  const result = await createAndApproveSwarm({
    runId: "run_1",
    goal: "g",
    plan: PLAN,
    maxAgents: 999,
    maxRounds: 1,
    fetchImpl,
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.failure.stage, "approve");
    assert.equal(result.failure.code, "agents_over_cap");
  }
  assert.equal(calls.length, 2);
});

/* ---------------------------------------------------------------- *
 * 批准前零写请求
 * ---------------------------------------------------------------- */

test("批准卡渲染路径里没有 fetch：两个动作只在点击/回车时触发", () => {
  const card = read("src/components/swarm/swarm-flow-card.tsx");
  const approval = read("src/components/swarm/swarm-plan-approval-card.tsx");
  const hook = read("src/lib/hooks/use-swarm-flow.ts");

  // 卡片只能是「点击 → 动作」；出现 useEffect 里 fetch 就等于渲染即写。
  for (const source of [card, approval]) {
    for (const match of source.matchAll(/useEffect\(\(\) => \{[\s\S]*?\}, \[[^\]]*\]\);/g)) {
      assert.doesNotMatch(match[0], /fetch\(/, "卡片不能在 effect 里发请求");
    }
  }
  // 卡片里唯一允许出现的写请求来自 api.decompose / api.approve（hook 的方法）。
  assert.match(card, /onClick=\{\(\) => void api\.decompose\(\)\}/);
  assert.match(card, /onApprove=\{api\.approve\}/, "批准必须走 hook 的 approve（plan → approve 同一手势）");

  // hook 自己不能在挂载时自动 decompose / approve：只允许网关与视图读取。
  const autoWrite = /useEffect\(\(\) => \{[\s\S]*?(?:decompose\(\)|approve\()[^;]*;[\s\S]*?\}, \[/g;
  assert.equal(autoWrite.test(hook), false, "hook 不能在 effect 里自动发起批准或生成计划");
});

test("批准卡真的被挂进对话流，而不是留在仓库里当死代码", () => {
  const card = read("src/components/swarm/swarm-flow-card.tsx");
  const approval = read("src/components/swarm/swarm-plan-approval-card.tsx");
  // 唯一入口是流程卡；三张 S6 组件（批准卡 / Agents / Results）都必须有活的调用方。
  assert.match(card, /from "\.\/swarm-plan-approval-card"/);
  assert.match(card, /<SwarmPlanApprovalCard/);
  assert.match(read("src/components/swarm/swarm-dock-panel.tsx"), /<SwarmAgentsPanel/);
  assert.match(read("src/components/swarm/swarm-dock-panel.tsx"), /<SwarmResults/);
  // 批准卡在「还没有 swarmId」的预览阶段也能用：提交动作必须可外置。
  assert.match(approval, /onApprove\?: \(commit: \{ maxAgents: number; maxRounds: number \}\)/);
  assert.match(approval, /if \(onApprove\) \{/);
});

/* ---------------------------------------------------------------- *
 * 只跑一轮的提示
 * ---------------------------------------------------------------- */

test("repeatIfEvaluable=false 时必须出现「只会跑一轮」", () => {
  const card = read("src/components/swarm/swarm-flow-card.tsx");
  assert.match(card, /data-swarm-single-round/);
  assert.match(card, /swarm\.flow\.singleRound/);
  assert.match(zh["swarm.flow.singleRound"], /只会跑一轮/);
  assert.match(en["swarm.flow.singleRound"].toLowerCase(), /one round/);
});

/* ---------------------------------------------------------------- *
 * 结果面板：覆盖 N/M 与失败成员
 * ---------------------------------------------------------------- */

const members: SwarmMemberView[] = [
  {
    id: "m1", nodeName: "并行验证", ordinal: 1, suffix: "", role: "researcher",
    round: 1, status: "done", resultText: "假设 A 成立", errorCode: "",
  },
  {
    id: "m2", nodeName: "并行验证", ordinal: 2, suffix: "", role: "researcher",
    round: 1, status: "error", resultText: "", errorCode: "member_timeout",
  },
];

test("结果汇总：覆盖 N/M 与失败数来自成员状态", () => {
  const summary = summariseSwarm(members, [{ index: 1 }]);
  assert.equal(summary.covered, 1);
  assert.equal(summary.total, 2);
  assert.equal(summary.failed, 1);
  assert.deepEqual(summary.rounds, [1]);
  assert.match(zh["swarm.results.summary"], /覆盖 \{covered\}\/\{total\}/);
  // 失败成员的原因必须能显示（面板里用 name + reason 两个占位）。
  assert.match(zh["swarm.panel.failedMember"], /\{name\}/);
  assert.match(zh["swarm.panel.failedMember"], /\{reason\}/);
});

test("Results 面板按 report 的 coverage 字段渲染，未生成时显示 pending 而不是空白", () => {
  const panel = read("src/components/swarm/swarm-dock-panel.tsx");
  assert.match(panel, /api\.report\.coverage/);
  assert.match(panel, /swarm\.panel\.reportPending/);
  assert.match(zh["swarm.panel.reportPending"], /尚未生成/);
});

/* ---------------------------------------------------------------- *
 * 面板落地
 * ---------------------------------------------------------------- */

test("布局键新增 swarm，且默认可见", () => {
  assert.equal(LAYOUT_PANELS.some((panel) => panel.key === "swarm"), true);
  assert.equal(DEFAULT_PANEL_VISIBILITY.swarm, true);
  assert.equal(LAYOUT_PANEL_ORDER.includes("swarm"), true);
  // 老版本存过的偏好没有 swarm 键：必须落到默认（可见），不能被静默隐藏。
  assert.equal(parsePanelVisibility("todo:0,notes:0").swarm, true);
});

test("新增的 swarm.* 键在每种语言里都存在且非空", () => {
  const keys = Object.keys(zh).filter((key) => key.startsWith("swarm.") || key === "layout.swarm" || key === "panel.swarm");
  assert.ok(keys.length >= 20);
  for (const locale of LOCALES.map((entry) => entry.value)) {
    const table = MESSAGES[locale] as unknown as Record<string, string>;
    for (const key of keys) {
      assert.equal(typeof table[key], "string", `${locale} 缺 ${key}`);
      assert.ok(table[key].trim().length > 0, `${locale} 的 ${key} 是空串`);
    }
  }
});

test("steering 回显服务端的 appliedRound（下一轮生效），不本地宣布立即生效", () => {
  const panel = read("src/components/swarm/swarm-agents-panel.tsx");
  assert.match(panel, /steer\?\.appliedRound/);
  assert.match(panel, /swarm\.agents\.steerApplied/);
  assert.match(zh["swarm.agents.steerApplied"], /第 \{round\} 轮/);
});

test("对话流里挂的是卡片，不是塞进气泡的纯文本", () => {
  const shell = read("src/components/workbench/biomni/task/TaskShell.tsx");
  assert.match(shell, /<SwarmFlowCard api=\{swarmFlow\} \/>/);
  assert.match(shell, /<SwarmDockPanel key=\{p\.key\} api=\{swarmFlow\}/);
  // 父 run 通过会话过滤取得，不伪造 run id。
  assert.match(read("src/lib/hooks/use-swarm-flow.ts"), /agent-runs\?conversationId=/);
  assert.match(read("src/app/api/agent-runs/route.ts"), /conversationId \? \{ conversationId \} : \{\}/);
});

/* ---------------------------------------------------------------- *
 * 鉴权头：漏掉会表现成「生成计划能过、批准 401」
 * ---------------------------------------------------------------- */

test("plan 与 approve 都带上调用方的鉴权头", async () => {
  const { calls, fetchImpl } = recorder({
    plan: { status: 201, body: { swarm: { id: "sw_1", planRevision: 1 } } },
    "sw_1/approve": { status: 200, body: {} },
  });
  const result = await createAndApproveSwarm({
    runId: "run_1",
    goal: "g",
    plan: PLAN,
    maxAgents: 2,
    maxRounds: 1,
    headers: { "X-User-Id": "u_1", Authorization: "Bearer tok" },
    fetchImpl,
  });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.headers.get("x-user-id"), "u_1");
    assert.equal(call.headers.get("authorization"), "Bearer tok");
    assert.equal(call.headers.get("content-type"), "application/json");
  }
});

/* ---------------------------------------------------------------- *
 * 轮询退避
 * ---------------------------------------------------------------- */

test("退避：没推进就放大且封顶，有推进立刻回基线", () => {
  let delay = POLL_BASE_MS;
  const ladder: number[] = [delay];
  for (let i = 0; i < 8; i += 1) {
    delay = nextPollDelay({ current: delay, progressed: false });
    ladder.push(delay);
  }
  // 单调不减，且第一次放大就比基线大（否则等于没退避）。
  for (let i = 1; i < ladder.length; i += 1) assert.ok(ladder[i] >= ladder[i - 1]);
  assert.ok(ladder[1] > POLL_BASE_MS);
  assert.equal(Math.max(...ladder), POLL_MAX_MS, "必须封顶，否则空闲久了结果出来界面不动");
  assert.equal(nextPollDelay({ current: POLL_MAX_MS, progressed: false }), POLL_MAX_MS);

  // 有推进时不管当前退到多远都回到基线：推进期间的等待必须跟手。
  assert.equal(nextPollDelay({ current: POLL_MAX_MS, progressed: true }), POLL_BASE_MS);
  // 非法/缺省值按基线处理，不能变成 NaN 或 0（0 会打成紧循环）。
  assert.equal(nextPollDelay({ current: Number.NaN, progressed: false }), Math.round(POLL_BASE_MS * 1.7));
  assert.equal(nextPollDelay({ current: 0, progressed: false }), Math.round(POLL_BASE_MS * 1.7));
});

test("推进指纹只认状态/轮次/成员数，不认识字段抖动", () => {
  const base = swarmProgressKey({ status: "running", round: 1 }, 2);
  assert.equal(base, swarmProgressKey({ status: "running", round: 1 }, 2));
  assert.notEqual(base, swarmProgressKey({ status: "running", round: 2 }, 2), "进轮算推进");
  assert.notEqual(base, swarmProgressKey({ status: "running", round: 1 }, 3), "新成员算推进");
  assert.notEqual(base, swarmProgressKey({ status: "done", round: 1 }, 2), "状态变化算推进");
});

test("退避真的接在钩子上：轮询用 setTimeout 自调度，不用固定 interval", () => {
  const hook = read("src/lib/hooks/use-swarm-flow.ts");
  assert.doesNotMatch(hook, /setInterval/, "固定 interval 无法退避");
  assert.match(hook, /window\.setTimeout\(\(\) => void tick\(\), delay\)/);
  assert.match(hook, /nextPollDelay\(\{ current: delay, progressed \}\)/);
  // 卸载即停：cleanup 必须同时置 cancelled 并清掉待触发的定时器。
  assert.match(hook, /cancelled = true;\s*\n\s*window\.clearTimeout\(timer\);/);
});
