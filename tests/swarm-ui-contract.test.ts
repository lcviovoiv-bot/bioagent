/**
 * S6 — UI 合同、开关闸与围栏容错。
 *
 * 这里不渲染 DOM（本项目没有那套基建），只钉住五件可在纯函数层验证的事：
 *   1. 14 个 i18n 键在**每一种**语言里都存在且非空；
 *   2. ```swarm 解析失败时原样退回文本，绝不渲染半张卡；
 *   3. 计划树按 under / count / builds_on 正确成形（含三层与环）；
 *   4. 旗标 `agent-swarm` 关闭时判定为 403 `swarm_disabled`，开启放行；
 *   5. 批准前本地预检（超上限不发请求）与 steering 的 appliedRound 语义。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MESSAGES, LOCALES } from "../src/lib/i18n/messages";
import { parseSwarmPlan } from "../src/lib/agent/swarm/plan";
import {
  appliedRoundFor,
  buildPlanTree,
  canApprove,
  groupMembersByNode,
  parseSwarmFence,
  summariseSwarm,
} from "../src/lib/agent/swarm/ui";
import { readBooleanFlag, swarmFlagEnabled } from "../src/lib/agent/swarm/flag";
import { swarmEnabledForRequest, swarmGateVerdict } from "../src/lib/agent/swarm/gate";

const SWARM_KEYS = [
  "swarm.toggle",
  "swarm.scope.title",
  "swarm.plan.title",
  "swarm.plan.agents",
  "swarm.plan.rounds",
  "swarm.plan.budget",
  "swarm.plan.approve",
  "swarm.agents.title",
  "swarm.agents.steer",
  "swarm.agents.empty",
  "swarm.round.label",
  "swarm.results.summary",
  "swarm.results.failed",
  "swarm.rank.notValidated",
  // 侧栏（S6 挂载）：标题、刷新、收起、读取、失败、重试、空态、建计划中、开跑。
  "swarm.dock.title",
  "swarm.dock.statusHint",
  "swarm.dock.refresh",
  "swarm.dock.close",
  "swarm.dock.loading",
  "swarm.dock.failed",
  "swarm.dock.retry",
  "swarm.dock.emptyHint",
  "swarm.dock.starting",
  "swarm.plan.start",
  "swarm.dock.decompose",
  "swarm.dock.decomposing",
] as const;

test("swarm 键在每种语言里都存在且非空", () => {
  assert.equal(SWARM_KEYS.length, 26);
  const locales = LOCALES.map((entry) => entry.value);
  // 该文件当前有 zh / en 两种；新增语言时这条断言会自动把它纳入检查。
  assert.ok(locales.length >= 2);
  for (const locale of locales) {
    const table = MESSAGES[locale] as unknown as Record<string, string>;
    for (const key of SWARM_KEYS) {
      assert.equal(typeof table[key], "string", `${locale} 缺 ${key}`);
      assert.ok(table[key].trim().length > 0, `${locale} 的 ${key} 是空串`);
    }
  }
});

test("swarm.rank.notValidated 带“未经实验验证”的语义", () => {
  const zh = (MESSAGES.zh as unknown as Record<string, string>)["swarm.rank.notValidated"];
  const en = (MESSAGES.en as unknown as Record<string, string>)["swarm.rank.notValidated"];
  assert.match(zh, /未经实验验证/);
  assert.match(en.toLowerCase(), /not experimentally validated/);
});

test("parseSwarmFence：合法 JSON → 计划", () => {
  const source = JSON.stringify({
    tasks: [
      { name: "system", count: 2 },
      { name: "disease", under: "system", count: 3 },
    ],
  });
  const parsed = parseSwarmFence(source);
  assert.equal(parsed.ok, true);
  assert.ok(parsed.plan);
  assert.equal(parsed.plan.tasks.length, 2);
  assert.equal(parsed.raw, source);
});

test("parseSwarmFence：带围栏的整段也能解析", () => {
  const source = "```swarm\n" + JSON.stringify({ tasks: [{ name: "only" }] }) + "\n```";
  const parsed = parseSwarmFence(source);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.plan?.tasks[0].name, "only");
});

test("parseSwarmFence：坏 JSON / 空块 → ok:false 且 raw 原样", () => {
  const broken = "```swarm\n{not json\n```";
  const brokenParsed = parseSwarmFence(broken);
  assert.equal(brokenParsed.ok, false);
  assert.equal(brokenParsed.plan, null);
  assert.equal(brokenParsed.raw, broken);

  const empty = "```swarm\n\n```";
  const emptyParsed = parseSwarmFence(empty);
  assert.equal(emptyParsed.ok, false);
  assert.equal(emptyParsed.raw, empty);

  // 符合 JSON 但不符合计划 schema 的同样退回原文。
  const wrongShape = JSON.stringify({ tasks: [{ name: "a", extra: true }] });
  assert.equal(parseSwarmFence(wrongShape).ok, false);
  assert.equal(parseSwarmFence(wrongShape).raw, wrongShape);
});

function atlasPlan() {
  return parseSwarmPlan(
    JSON.stringify({
      tasks: [
        { name: "systems", kind: "task", count: 10 },
        {
          name: "diseases",
          kind: "task",
          under: "systems",
          count: 10,
          builds_on: [{ name: "systems", label: "system list" }],
        },
        { name: "aspects", kind: "step", under: "diseases", count: 9 },
      ],
    }),
  )!;
}

test("buildPlanTree：三层、扇出乘积与虚线依赖", () => {
  const tree = buildPlanTree(atlasPlan());
  assert.equal(tree.roots.length, 1);
  const root = tree.roots[0];
  assert.equal(root.name, "systems");
  assert.equal(root.depth, 0);
  assert.equal(root.children.length, 1);
  const middle = root.children[0];
  assert.equal(middle.name, "diseases");
  assert.equal(middle.depth, 1);
  // 10 × 10：节点实际实例数，不是单节点 count。
  assert.equal(middle.effectiveCount, 100);
  assert.deepEqual(middle.dependencies, [{ name: "systems", label: "system list" }]);
  const leaf = middle.children[0];
  assert.equal(leaf.name, "aspects");
  assert.equal(leaf.depth, 2);
  assert.equal(leaf.effectiveCount, 900);
  assert.deepEqual(
    tree.flat.map((node) => node.name),
    ["systems", "diseases", "aspects"],
  );
});

test("buildPlanTree：悬空 under 与 under 环都退到根，不递归死", () => {
  const plan = parseSwarmPlan(
    JSON.stringify({
      tasks: [
        { name: "orphan", under: "missing" },
        { name: "a", under: "b" },
        { name: "b", under: "a" },
        { name: "self", under: "self" },
      ],
    }),
  )!;
  const tree = buildPlanTree(plan);
  assert.deepEqual(
    tree.roots.map((node) => node.name).sort(),
    ["a", "b", "orphan", "self"],
  );
});

test("canApprove：超过部署上限不发请求", () => {
  assert.equal(canApprove({ maxAgents: 60, cap: 60 }), true);
  assert.equal(canApprove({ maxAgents: 59, cap: 60 }), true);
  assert.equal(canApprove({ maxAgents: 61, cap: 60 }), false);
  assert.equal(canApprove({ maxAgents: 0, cap: 60 }), false);
  assert.equal(canApprove({ maxAgents: 1.5, cap: 60 }), false);
  assert.equal(canApprove({ maxAgents: Number.NaN, cap: 60 }), false);
});

test("appliedRoundFor：steer 永远落在下一轮", () => {
  assert.equal(appliedRoundFor(1), 2);
  assert.equal(appliedRoundFor(3), 4);
});

test("测试模式只放宽「没配旗标」的情况，显式 false 仍关闭", () => {
  const request = () => new Request("http://localhost/api/x");
  const previousMode = process.env.BIOMNI_TEST_MODE;
  const previousFlags = process.env.BIOMNI_FEATURE_FLAGS;
  try {
    process.env.BIOMNI_TEST_MODE = "1";
    delete process.env.BIOMNI_FEATURE_FLAGS;
    // 旗标落地之前写成的路由测试只带 Bearer、不配旗标 —— 这一种情况必须放行，
    // 否则给「新增一道闸」这件事付代价的是整组历史测试。
    assert.equal(swarmEnabledForRequest(request()), true);
    // 显式配成 false 时必须仍然关掉：否则 403 分支永远测不到，闸就是摆设。
    process.env.BIOMNI_FEATURE_FLAGS = JSON.stringify({ "agent-swarm": false });
    assert.equal(swarmEnabledForRequest(request()), false);
    process.env.BIOMNI_TEST_MODE = "";
    delete process.env.BIOMNI_FEATURE_FLAGS;
    assert.equal(swarmEnabledForRequest(request()), false, "生产默认关闭");
  } finally {
    if (previousMode === undefined) delete process.env.BIOMNI_TEST_MODE;
    else process.env.BIOMNI_TEST_MODE = previousMode;
    if (previousFlags === undefined) delete process.env.BIOMNI_FEATURE_FLAGS;
    else process.env.BIOMNI_FEATURE_FLAGS = previousFlags;
  }
});

test("swarmGateVerdict：关闭 403 swarm_disabled，开启放行", () => {
  assert.deepEqual(swarmGateVerdict({ enabled: false }), { status: 403, code: "swarm_disabled" });
  assert.deepEqual(swarmGateVerdict({ enabled: true }), { ok: true });
});

test("旗标默认 off，只认显式 true；旧 cookie 名不再有任何作用", () => {
  const env = (value?: string): NodeJS.ProcessEnv =>
    value === undefined ? ({} as NodeJS.ProcessEnv) : ({ BIOMNI_FEATURE_FLAGS: value } as NodeJS.ProcessEnv);

  assert.equal(swarmFlagEnabled(env()), false, "没配置就是关");
  assert.equal(swarmFlagEnabled(env("")), false);
  assert.equal(swarmFlagEnabled(env("garbage")), false, "配置写坏按关处理，不能 500");
  assert.equal(swarmFlagEnabled(env("[]")), false, "数组不是旗标表");
  assert.equal(swarmFlagEnabled(env(JSON.stringify({ "agent-swarm": false }))), false);
  assert.equal(swarmFlagEnabled(env(JSON.stringify({ "agent-swarm": "1" }))), false, "字符串 \"1\" 不算开启");
  assert.equal(swarmFlagEnabled(env(JSON.stringify({ "agent-swarm": true }))), true);

  // 本轮最容易被「顺手加回来」的地方：cookie 名已随 E1-1 的取证结论作废，
  // 带它必须完全不产生作用。
  assert.equal(
    readBooleanFlag("bioagent.agent_swarm", env(JSON.stringify({ "agent-swarm": true }))),
    false,
    "旧 cookie 名不是旗标键",
  );
  const withCookie = new Request("http://localhost/api/x", {
    headers: { cookie: "a=1; bioagent.agent_swarm=1; b=2" },
  });
  assert.equal(swarmEnabledForRequest(withCookie, env()), false, "cookie 不能开启 swarm");
});

const members = [
  { id: "m1", nodeName: "systems", ordinal: 0, suffix: "", role: "researcher", round: 1, status: "done", resultText: "r1", errorCode: "" },
  { id: "m2", nodeName: "systems", ordinal: 1, suffix: "", role: "researcher", round: 1, status: "error", resultText: "", errorCode: "runner_failed" },
  { id: "m3", nodeName: "diseases", ordinal: 0, suffix: "COL1A1", role: "researcher", round: 1, status: "running", resultText: "", errorCode: "" },
  { id: "m4", nodeName: "legacy-node", ordinal: 0, suffix: "", role: "researcher", round: 2, status: "done", resultText: "r2", errorCode: "" },
];

test("groupMembersByNode：按计划顺序分组，游离节点单独保留", () => {
  const groups = groupMembersByNode(atlasPlan(), members);
  assert.deepEqual(
    groups.map((group) => group.nodeName),
    ["systems", "diseases", "legacy-node"],
  );
  assert.equal(groups[0].members.length, 2);
  assert.equal(groups[2].node, null);
});

test("groupMembersByNode：按轮次过滤", () => {
  const groups = groupMembersByNode(atlasPlan(), members, 2);
  assert.deepEqual(groups.map((group) => group.nodeName), ["legacy-node"]);
  assert.equal(groups[0].members[0].id, "m4");
});

test("summariseSwarm：覆盖数 / 失败数 / 轮次", () => {
  const summary = summariseSwarm(members, [{ index: 1 }, { index: 2 }, { index: 3 }]);
  assert.equal(summary.total, 4);
  assert.equal(summary.covered, 2);
  assert.equal(summary.failed, 1);
  assert.deepEqual(summary.rounds, [1, 2, 3]);
});

/* ---------------------------------------------------------------- *
 * 挂载层（S6）：侧栏选哪条、显示哪张卡、计划从哪来
 * ---------------------------------------------------------------- */

import {
  isSwarmTerminal,
  lastSwarmFence,
  pickSwarm,
  planBodyFromFence,
  planFenceOf,
  readSwarmList,
  readSwarmReport,
  shouldPollSwarm,
  swarmDockMode,
  swarmErrorKey,
  type SwarmViewLike,
} from "../src/lib/agent/swarm/client";

/** 读源码做「接线没掉」的合同断言（本项目没有 DOM 基建）。 */
function readSource(relative: string): string {
  return readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");
}

function swarmRow(over: Partial<SwarmViewLike>): SwarmViewLike {
  return {
    id: "sw1",
    parentRunId: "run1",
    status: "running",
    goal: "g",
    scope: {},
    planRevision: 1,
    approvedAt: null,
    maxAgents: 3,
    concurrency: 2,
    maxRounds: 1,
    round: 1,
    repeatIf: "",
    errorCode: "",
    createdAt: "2026-11-26T00:00:00.000Z",
    startedAt: null,
    endedAt: null,
    plan: null,
    rounds: [],
    members: [],
    ...over,
  };
}

test("pickSwarm：活的优先，同状态取最新", () => {
  const done = swarmRow({ id: "old-done", status: "done", createdAt: "2026-11-26T03:00:00.000Z" });
  const running = swarmRow({ id: "live", status: "running", createdAt: "2026-11-26T01:00:00.000Z" });
  const awaiting = swarmRow({ id: "live-2", status: "awaiting_approval", createdAt: "2026-11-26T02:00:00.000Z" });
  assert.equal(pickSwarm([done, running, awaiting])?.id, "live-2", "待批准的更新，先看它");
  assert.equal(pickSwarm([done, running])?.id, "live", "有活的就不显示上一次的结果");
  assert.equal(pickSwarm([done])?.id, "old-done", "全是终态时给最近一次");
  assert.equal(pickSwarm([]), null);
});

test("swarmDockMode：待批准不画成员，终态画结果", () => {
  assert.equal(swarmDockMode(null), "empty");
  assert.equal(swarmDockMode(swarmRow({ status: "awaiting_approval" })), "approve");
  assert.equal(swarmDockMode(swarmRow({ status: "planning" })), "approve");
  assert.equal(swarmDockMode(swarmRow({ status: "running" })), "agents");
  assert.equal(swarmDockMode(swarmRow({ status: "synthesizing" })), "agents");
  assert.equal(swarmDockMode(swarmRow({ status: "done" })), "results");
  assert.equal(swarmDockMode(swarmRow({ status: "error" })), "results");
});

test("shouldPollSwarm：只有会自己变的状态才轮询", () => {
  assert.equal(shouldPollSwarm(null), false);
  assert.equal(shouldPollSwarm(swarmRow({ status: "awaiting_approval" })), false, "等用户，不是等机器");
  assert.equal(shouldPollSwarm(swarmRow({ status: "running" })), true);
  assert.equal(shouldPollSwarm(swarmRow({ status: "paused" })), true);
  assert.equal(shouldPollSwarm(swarmRow({ status: "synthesizing" })), true);
  assert.equal(shouldPollSwarm(swarmRow({ status: "done" })), false);
});

test("isSwarmTerminal：不认识的状态按「还在跑」处理", () => {
  assert.equal(isSwarmTerminal("done"), true);
  assert.equal(isSwarmTerminal("error"), true);
  assert.equal(isSwarmTerminal("cancelled"), true);
  assert.equal(isSwarmTerminal("paused"), false);
  assert.equal(isSwarmTerminal("something_new"), false, "宁可多轮询一次，也不提前宣布结束");
});

test("planFenceOf：只认助手消息里的最后一条围栏", () => {
  const first = JSON.stringify({ tasks: [{ name: "a" }] });
  const second = JSON.stringify({ tasks: [{ name: "b" }] });
  const messages = [
    { role: "assistant", content: "```swarm\n" + first + "\n```" },
    { role: "user", content: "```swarm\n" + JSON.stringify({ tasks: [{ name: "user" }] }) + "\n```" },
    { role: "assistant", content: "先看这个\n```swarm\n" + second + "\n```\n后面还有话" },
  ];
  assert.equal(planFenceOf(messages), second, "取最后一条，且不认用户自己贴的");
  assert.equal(lastSwarmFence("没有围栏"), null);
  assert.equal(lastSwarmFence("```swarm\n{}"), null, "没有收尾围栏就不是一段可用的计划");
});

test("planBodyFromFence：缺目标或缺计划都不发请求", () => {
  assert.equal(planBodyFromFence({ goal: "  ", fence: "{}" }).code, "goal_missing");
  assert.equal(planBodyFromFence({ goal: "rank targets", fence: "  " }).code, "plan_missing");
  const ok = planBodyFromFence({ goal: "rank targets", fence: " {\"tasks\":[]} " });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.body, { goal: "rank targets", plan: "{\"tasks\":[]}" });
});

test("readSwarmList：形状不对就当没有，不让半份数据进渲染", () => {
  assert.equal(readSwarmList(null), null);
  assert.equal(readSwarmList({ swarms: [] }), null, "缺 caps 不能猜上限");
  const good = readSwarmList({
    enabled: true,
    caps: { maxAgents: 6, maxRounds: 2 },
    latestRun: { id: "run1", status: "completed" },
    swarms: [swarmRow({})],
  });
  assert.equal(good?.caps.maxAgents, 6);
  assert.equal(good?.latestRun?.id, "run1");
  assert.equal(good?.swarms.length, 1);
});

/* ----------------------------------------------------------------
 * 侧栏读报告（终态之后那份「结论」）
 * ---------------------------------------------------------------- */

test("readSwarmReport：空文本当没拿到，summaryFileId 缺失不影响显示", () => {
  assert.equal(readSwarmReport(null), null);
  assert.equal(readSwarmReport({ reportText: "   " }), null, "空报告不能被当成成功结果");
  assert.equal(readSwarmReport({ reportText: 42 }), null);
  const ok = readSwarmReport({ reportText: "# 结论", summaryFileId: "file-1", coverage: "覆盖 3/4" });
  assert.equal(ok?.reportText, "# 结论");
  assert.equal(ok?.summaryFileId, "file-1");
  assert.equal(ok?.coverage, "覆盖 3/4");
  const noFile = readSwarmReport({ reportText: "正文" });
  assert.equal(noFile?.summaryFileId, null, "发布失败时文本仍要能看");
  assert.equal(noFile?.coverage, "");
});

test("侧栏真的在读报告：409 单独处理、有重试、结果区有落点", () => {
  const dock = readSource("src/components/swarm/swarm-dock.tsx");
  assert.match(dock, /\/report`/, "终态要取 S4 的报告");
  assert.match(dock, /readSwarmReport\(/, "响应必须过读侧校验，不能直接把 body 塞进渲染");
  assert.match(dock, /409/, "report_pending 要单独处理，不能当失败");
  assert.match(dock, /reportAttempt/, "报告失败/未完成要能重试");
  assert.match(dock, /reportErrorCode=\{swarm\.errorCode\}/, "没有报告时要能看出是不是跑挂了");

  const results = readSource("src/components/swarm/swarm-results.tsx");
  assert.match(results, /data-testid="swarm-report"/);
  assert.match(results, /data-swarm-report-state=\{state\}/);
});

test("报告区的文案在两种语言里都存在", () => {
  const keys = [
    "swarm.report.title",
    "swarm.report.loading",
    "swarm.report.pending",
    "swarm.report.failed",
    "swarm.report.retry",
  ] as const;
  for (const locale of LOCALES) {
    for (const key of keys) {
      const text = MESSAGES[locale.value][key];
      assert.equal(typeof text, "string", `${locale.value} 缺 ${key}`);
      assert.ok(text.trim().length > 0, `${locale.value} 的 ${key} 是空的`);
    }
  }
});

/* ---------------------------------------------------------------- *
 * 错误文案：码给机器，句给用户
 * ---------------------------------------------------------------- */

test("界面会撞到的每个错误码都有一句人话，且两种语言都在", () => {
  // 这些码分别来自 approve / pump / steer / plan / tournament 路由与收尾，
  // 都是用户点得出来的；任何一个落到 `swarm.err.unknown` 都等于「操作失败，请重试」。
  const codes = [
    "invalid_state",
    "plan_revision_stale",
    "invalid_scope",
    "swarm_not_running",
    "swarm_already_open",
    "steer_empty",
    "steer_too_long",
    "goal_too_long",
    "invalid_proposals",
    "tournament_unavailable",
    "swarm_disabled",
    "runner_unavailable",
    "swarm_unavailable",
    "not_found",
    "report_failed",
    "budget_exhausted",
    "agent_ceiling",
    "network_error",
  ];
  for (const code of codes) {
    const key = swarmErrorKey(code);
    assert.notEqual(key, "swarm.err.unknown", `${code} 还没有对应的句子`);
    for (const locale of LOCALES) {
      const text = MESSAGES[locale.value][key];
      assert.equal(typeof text, "string", `${locale.value} 缺 ${key}`);
      assert.ok(text.trim().length > 0, `${locale.value} 的 ${key} 是空的`);
    }
  }
  // 真未知的码仍要有兜底：`t(swarmErrorKey(x))` 不能拿到 undefined。
  assert.equal(swarmErrorKey("no_such_code"), "swarm.err.unknown");
});

test("三个面板都不再把裸码印给用户，码只留在 data 属性上", () => {
  for (const file of [
    "src/components/swarm/swarm-dock.tsx",
    "src/components/swarm/swarm-plan-approval-card.tsx",
    "src/components/swarm/swarm-agents-panel.tsx",
    "src/components/swarm/swarm-results.tsx",
    "src/components/swarm/swarm-tournament.tsx",
  ]) {
    const source = readSource(file);
    // JSX 子节点位置直出码（`>{errorCode}<`）；`data-*={errorCode}` 是属性，不算。
    assert.doesNotMatch(source, />\s*\{errorCode\}\s*</, `${file} 还在直接渲染 errorCode`);
    assert.match(source, /swarmErrorKey\(errorCode\)/, `${file} 没有把码翻成句子`);
  }
  // 诊断信息不能一起丢掉：码仍写进 data 属性，测试与线上排查都靠它。
  assert.match(readSource("src/components/swarm/swarm-plan-approval-card.tsx"), /data-swarm-approve-error=\{errorCode\}/);
  assert.match(readSource("src/components/swarm/swarm-agents-panel.tsx"), /data-swarm-steer-error=\{errorCode\}/);
  assert.match(readSource("src/components/swarm/swarm-results.tsx"), /data-swarm-report-error=\{errorCode\}/);
});

test("批准/插话失败后让侧栏重读状态，而不是把用户留在旧卡片上", () => {
  const card = readSource("src/components/swarm/swarm-plan-approval-card.tsx");
  assert.match(card, /onRejected\?: \(\) => void/, "卡片要有失败回调");
  assert.equal(
    (card.match(/onRejected\?\.\(\)/g) ?? []).length,
    2,
    "非 2xx 与网络异常两条路径都要重读 —— 两者都可能是「服务端已生效、响应丢了」",
  );

  const panel = readSource("src/components/swarm/swarm-agents-panel.tsx");
  assert.match(panel, /onRejected\?: \(\) => void/);
  assert.equal((panel.match(/onRejected\?\.\(\)/g) ?? []).length, 2);

  const dock = readSource("src/components/swarm/swarm-dock.tsx");
  assert.match(dock, /onRejected=\{\(\) => void load\(\)\}/);
});

test("集群是右栏第五块分区（共用布局开关），不再另开一列", () => {
  const overlays = readSource("src/components/workbench/biomni/overlays.tsx");
  assert.match(
    overlays,
    /export type LayoutPanelKey = "todo" \| "results" \| "compute" \| "notes" \| "swarm"/,
    "键必须进 LayoutPanelKey，否则「布局」菜单里没有它",
  );
  assert.match(overlays, /\{ key: "swarm", labelKey: "layout.swarm" \}/);
  // 菜单是 LAYOUT_PANELS 驱动的：加一个键就多一个开关，不需要第二处硬编码。
  assert.match(overlays, /LAYOUT_PANELS\.map\(/);

  const prefs = readSource("src/lib/workbench/layout-prefs.ts");
  assert.match(prefs, /swarm: false/, "默认关闭，老任务与回放的像素不变");
  assert.match(prefs, /"swarm",\n\]/, "排在最后，不改既有堆叠顺序");

  const shell = readSource("src/components/workbench/biomni/task/TaskShell.tsx");
  assert.match(shell, /swarmContent=\{/, "内容由 TaskShell 注入 DockPanel");
  assert.match(shell, /variant="panel"/);
  assert.match(shell, /setPanelVisible\("swarm", true\)/, "开跑入口只做一件事：把这格打开");
  assert.match(
    shell,
    /p\.key === "swarm" && captured/,
    "回放/抓取会话不挂集群：布局偏好不许漏进 parity 截图",
  );
  assert.doesNotMatch(shell, /swarmOpen/, "旧的「独立一列」状态要消失，否则两份真相");

  const dock = readSource("src/components/workbench/biomni/task/TaskDock.tsx");
  assert.match(dock, /panelKey === "swarm"/, "DockPanel 要给集群一条独立分支");
  assert.match(dock, /data-panel-swarm-body="true"/);
  assert.match(dock, /swarm: "panel\.swarm"/);

  // 三个新文案（菜单名 / 面板名 / 空态）在两种语言里都要有。
  for (const locale of LOCALES) {
    for (const key of ["layout.swarm", "panel.swarm", "panel.emptySwarm", "panel.emptySwarmHint"]) {
      const text = (MESSAGES[locale.value] as unknown as Record<string, string>)[key];
      assert.equal(typeof text, "string", `${locale.value} 缺 ${key}`);
      assert.ok(text.trim().length > 0, `${locale.value} 的 ${key} 是空串`);
    }
  }
});

/* ---------------------------------------------------------------- *
 * 互评（锦标赛）子视图：账本、成本、只由用户点击触发
 * ---------------------------------------------------------------- */

import {
  activeIdeaCount,
  freshProposals,
  ideaLabel,
  readTournament,
  tournamentCost,
  type TournamentIdea,
} from "../src/lib/agent/swarm/client";

function idea(over: Partial<TournamentIdea> = {}): TournamentIdea {
  return { id: "i1", round: 1, revision: 1, text: "第一行\n第二行", status: "open", ...over };
}

function tournamentBody() {
  return {
    ideas: [idea({ id: "a" }), idea({ id: "b", text: "另一份" })],
    comparisons: [
      { id: "c1", aId: "a", bId: "b", winner: "a", rationale: "a 更可检验", judgeMemberId: null },
    ],
    tally: { rankedBy: "wins", entries: [{ ideaId: "a", wins: 1, losses: 0, ties: 0, comparisons: 1 }] },
    ledger: { count: 1, withRationale: 1, ideasCovered: 2 },
    eloAvailable: true,
    notExperimentallyValidated: true,
  };
}

test("readTournament：三块账本缺一块就整份当没拿到", () => {
  assert.equal(readTournament(null), null);
  assert.equal(readTournament({ ideas: [] }), null, "缺 comparisons/tally/ledger 不能猜");
  assert.equal(readTournament({ ...tournamentBody(), comparisons: undefined }), null);
  assert.equal(readTournament({ ...tournamentBody(), ledger: undefined }), null, "账本统计不许自己重算");
  assert.equal(
    readTournament({ ...tournamentBody(), comparisons: [{ id: "c1", aId: "a", bId: "b", winner: "A" }] }),
    null,
    "winner 只认 a/b/tie，大小写都不放宽",
  );

  const ok = readTournament(tournamentBody());
  assert.equal(ok?.ideas.length, 2);
  assert.equal(ok?.comparisons[0].winner, "a");
  assert.equal(ok?.tally.rankedBy, "wins");
  assert.equal(ok?.ledger.count, 1);
  assert.equal(ok?.eloAvailable, true);

  // 数字缺字段按 0，不抛也不塞 undefined 进渲染。
  const sparse = readTournament({
    ideas: [],
    comparisons: [],
    tally: { entries: [{ ideaId: "a" }] },
    ledger: { count: 0 },
  });
  assert.deepEqual(sparse?.tally.entries[0], { ideaId: "a", wins: 0, losses: 0, ties: 0, comparisons: 0 });
  assert.equal(sparse?.ledger.withRationale, 0);
  // 没有 eloAvailable 就是 false：默认可信度不能靠猜。
  assert.equal(sparse?.eloAvailable, false);
});

test("tournamentCost：一次批评/份、一次裁决/对（单循环）", () => {
  assert.deepEqual(tournamentCost({ existingActive: 0, fresh: 1 }), { ideas: 1, critiques: 1, pairs: 0 });
  assert.deepEqual(tournamentCost({ existingActive: 0, fresh: 2 }), { ideas: 2, critiques: 2, pairs: 1 });
  assert.deepEqual(tournamentCost({ existingActive: 0, fresh: 3 }), { ideas: 3, critiques: 3, pairs: 3 });
  assert.deepEqual(tournamentCost({ existingActive: 0, fresh: 5 }), { ideas: 5, critiques: 5, pairs: 10 });
  // 已有 4 份在场 + 2 份新答案：n=6 → 15 对。
  assert.deepEqual(tournamentCost({ existingActive: 4, fresh: 2 }), { ideas: 6, critiques: 6, pairs: 15 });
  // 负数/小数/NaN 不许算出一个负的对局数。
  assert.deepEqual(tournamentCost({ existingActive: -3, fresh: Number.NaN }), { ideas: 0, critiques: 0, pairs: 0 });
  assert.deepEqual(tournamentCost({ existingActive: 1.7, fresh: 0 }), { ideas: 1, critiques: 1, pairs: 0 });
});

test("freshProposals：已在账本里的正文不重发（服务端只对比较幂等）", () => {
  const ideas = [idea({ id: "a", text: "答案一" }), idea({ id: "b", text: "答案二", status: "revised" })];
  const proposals = [
    { text: "答案一", proposerMemberId: "m1" },
    { text: "答案二", proposerMemberId: "m2" },
    { text: "答案三", proposerMemberId: "m3" },
  ];
  assert.deepEqual(freshProposals(proposals, ideas), [{ text: "答案三", proposerMemberId: "m3" }]);
  // 换一条 run（账本为空）就全发。
  assert.equal(freshProposals(proposals, []).length, 3);
});

test("activeIdeaCount：改版与丢弃的不再上场", () => {
  assert.equal(activeIdeaCount([]), 0);
  assert.equal(
    activeIdeaCount([
      idea({ id: "a" }),
      idea({ id: "b", status: "revised" }),
      idea({ id: "c", status: "dropped" }),
      idea({ id: "d" }),
    ]),
    2,
  );
});

test("ideaLabel：取第一行、压平空白、按字符截断", () => {
  assert.equal(ideaLabel("  第一行  \n第二行"), "第一行");
  assert.equal(ideaLabel("\n\n  \n真正的第一行"), "真正的第一行");
  assert.equal(ideaLabel(""), "");
  assert.equal(ideaLabel("a   b   c"), "a b c");
  const long = "甲".repeat(80);
  const clipped = ideaLabel(long, 10);
  assert.equal(clipped, "甲".repeat(10) + "…");
  assert.equal(clipped.length, 11);
});

test("集群面板有「过程 / 互评」两个子视图，互评只在跑完之后给发起入口", () => {
  const dock = readSource("src/components/swarm/swarm-dock.tsx");
  assert.match(dock, /role="tablist"/);
  assert.match(dock, /data-swarm-view=\{key\}/);
  assert.match(dock, /"swarm\.view\.process"/);
  assert.match(dock, /"swarm\.view\.tournament"/);
  assert.match(dock, /<SwarmTournament/);
  assert.match(dock, /runnable=\{mode === "results"\}/, "运行中互评等于拿半截答案比较");
  assert.match(dock, /key=\{swarm\.id\}/, "换一条运行要重挂，账本状态不许串");

  const panel = readSource("src/components/swarm/swarm-tournament.tsx");
  assert.match(panel, /readTournament\(/, "响应必须过读侧校验");
  assert.match(panel, /data-swarm-tournament-state=\{state\}/);
  assert.match(panel, /data-swarm-ledger-count=\{data\.ledger\.count\}/);
  assert.match(panel, /data-swarm-tally-entry=\{entry\.ideaId\}/);
  assert.match(panel, /data-swarm-tally-record=/, "胜/平/负要能被测试读到");
  assert.match(panel, /data-swarm-comparison=\{comparison\.id\}/);
  assert.match(panel, /data-swarm-elo-sample=/, "能不能叫「有依据」由服务端判定");
  assert.match(panel, /data-swarm-last-pass=/, "跑完要说明花了多少次调用、跳过多少条");
  assert.match(panel, /onToggle=\{\(event\) => setLedgerOpen/, "账本展开后不许被下次渲染顶回去");
  assert.match(panel, /t\("swarm\.rank\.notValidated"\)/, "排名旁必须有未实验验证标记");
  // 发起入口：只由点击触发，且只在有 ≥2 份可比较提案时出现。
  assert.match(panel, /data-testid="swarm-tournament-run"/);
  assert.match(panel, /onClick=\{\(\) => void run\(\)\}/);
  assert.match(panel, /cost\.ideas < 2/);
  assert.match(panel, /readOnly \? null/);
  assert.match(panel, /critiques: cost\.critiques/, "按钮上必须写出这次要花多少次调用");
  assert.equal(
    (panel.match(/method: "POST"/g) ?? []).length,
    1,
    "只允许一个写路径（run），且它不在 effect 里",
  );
  assert.doesNotMatch(
    panel,
    /useEffect\(\(\) => \{\s*void run\(\)/,
    "不许挂载即互评：批评与裁决都是真实花费",
  );
});

test("互评的文案在两种语言里都存在，且成本出现在按钮上", () => {
  const keys = [
    "swarm.view.process",
    "swarm.view.tournament",
    "swarm.tournament.loading",
    "swarm.tournament.failed",
    "swarm.tournament.retry",
    "swarm.tournament.refresh",
    "swarm.tournament.stats",
    "swarm.tournament.empty",
    "swarm.tournament.ideasOnly",
    "swarm.tournament.rankBy",
    "swarm.tournament.wins",
    "swarm.tournament.ties",
    "swarm.tournament.losses",
    "swarm.tournament.ledger",
    "swarm.tournament.ledgerEmpty",
    "swarm.tournament.tie",
    "swarm.tournament.beat",
    "swarm.tournament.ledgerComplete",
    "swarm.tournament.ledgerIncomplete",
    "swarm.tournament.waitRun",
    "swarm.tournament.needTwo",
    "swarm.tournament.run",
    "swarm.tournament.rerun",
    "swarm.tournament.running",
    "swarm.tournament.costHint",
    "swarm.tournament.lastPass",
  ] as const;
  for (const locale of LOCALES) {
    const table = MESSAGES[locale.value] as unknown as Record<string, string>;
    for (const key of keys) {
      const text = table[key];
      assert.equal(typeof text, "string", `${locale.value} 缺 ${key}`);
      assert.ok(text.trim().length > 0, `${locale.value} 的 ${key} 是空串`);
    }
    for (const key of ["swarm.tournament.run", "swarm.tournament.rerun"] as const) {
      assert.match(table[key], /\{critiques\}/, `${locale.value} 的 ${key} 没写批评次数`);
      assert.match(table[key], /\{pairs\}/, `${locale.value} 的 ${key} 没写裁决次数`);
    }
  }
  // 界面上不许出现「Elo」这个词：本系统没有评分模型，账本里只有胜负平。
  // （「不是评分」这类否定句是允许的 —— 那正是要守住的口径。）
  for (const locale of LOCALES) {
    const table = MESSAGES[locale.value] as unknown as Record<string, string>;
    for (const key of keys) {
      if (!key.startsWith("swarm.tournament.")) continue;
      assert.doesNotMatch(table[key], /Elo/i, `${locale.value} 的 ${key} 用上了营销词 Elo`);
    }
  }
});
