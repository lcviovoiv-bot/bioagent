/**
 * S6 — UI 合同、开关闸与围栏容错。
 *
 * 这里不渲染 DOM（本项目没有那套基建），只钉住五件可在纯函数层验证的事：
 *   1. 14 个 i18n 键在**每一种**语言里都存在且非空；
 *   2. ```swarm 解析失败时原样退回文本，绝不渲染半张卡；
 *   3. 计划树按 under / count / builds_on 正确成形（含三层与环）；
 *   4. 开关关闭时判定为 403 `swarm_disabled`，开启放行；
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
import { parseSwarmEnabled, readSwarmEnabled } from "../src/lib/agent/swarm/pref";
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

test("测试模式只放宽“没有偏好”的情况，显式 0 仍关闭", () => {
  const request = (cookie?: string) =>
    new Request("http://localhost/api/x", { headers: cookie ? { cookie } : {} });
  const previous = process.env.BIOMNI_TEST_MODE;
  try {
    process.env.BIOMNI_TEST_MODE = "1";
    // 旧路由测试只带 Bearer，不带偏好 cookie。
    assert.equal(swarmEnabledForRequest(request()), true);
    assert.equal(swarmEnabledForRequest(request("bioagent.agent_swarm=0")), false);
    process.env.BIOMNI_TEST_MODE = "";
    assert.equal(swarmEnabledForRequest(request()), false);
  } finally {
    if (previous === undefined) delete process.env.BIOMNI_TEST_MODE;
    else process.env.BIOMNI_TEST_MODE = previous;
  }
});

test("swarmGateVerdict：关闭 403 swarm_disabled，开启放行", () => {
  assert.deepEqual(swarmGateVerdict({ enabled: false }), { status: 403, code: "swarm_disabled" });
  assert.deepEqual(swarmGateVerdict({ enabled: true }), { ok: true });
});

test("开关偏好默认 off，只认显式开启", () => {
  assert.equal(parseSwarmEnabled(undefined), false);
  assert.equal(parseSwarmEnabled(""), false);
  assert.equal(parseSwarmEnabled("garbage"), false);
  assert.equal(parseSwarmEnabled("0"), false);
  assert.equal(parseSwarmEnabled("1"), true);
  assert.equal(parseSwarmEnabled(" TRUE "), true);

  const withCookie = new Request("http://localhost/api/x", {
    headers: { cookie: "a=1; bioagent.agent_swarm=1; b=2" },
  });
  const withoutCookie = new Request("http://localhost/api/x", { headers: { cookie: "a=1" } });
  assert.equal(readSwarmEnabled(withCookie), true);
  assert.equal(readSwarmEnabled(withoutCookie), false);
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
