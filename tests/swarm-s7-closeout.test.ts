/**
 * S7 收口 — 三个「功能在、但用户看不懂/会踩」的缺口。
 *
 * 这一批不改布局、不加面板，只钉住三件在纯函数层可验证的事：
 *   1. `swarmView` 必须带 `repeatIfEvaluable`。`POST plan` 的 201 早就回过它，注释也写着
 *      「让批准卡能警告只会跑一轮」，但卡是从视图取数的 —— 字段不进视图，那句承诺就永远
 *      显示不出来。判据按持久化的 `repeat_if` 原文重算，围栏与 decompose 两条入口一致。
 *   2. 错误码必须翻译成人话，且三种「不可用」（开关关 / 执行器没配 / 计划被拒）不能共用
 *      一句。`run_not_terminal` 是**普通聊天会话最常见的一屏**（聊天只产出 Message，不产出
 *      AgentRun），原来直接把裸码用等宽红字打出来，用户既看不懂也修不了。
 *   3. 轮询不许用 `setInterval`：pump + load 慢于间隔时会叠加请求，同一时刻踢两次 pump。
 *
 * 不渲染 DOM —— 本项目没有那套基建（与 `swarm-ui-contract` 同一取舍）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { swarmView } from "../src/lib/agent/swarm/run";
import {
  nextPollDelay,
  POLL_BASE_MS,
  POLL_MAX_MS,
  swarmErrorKey,
  swarmProgressKey,
} from "../src/lib/agent/swarm/client";
import { LOCALES, MESSAGES, type MessageKey } from "../src/lib/i18n/messages";

/** 视图只读这些列；其余字段给最小合法值，避免把测试绑在 schema 上。 */
function swarmRow(repeatIf: string) {
  return {
    id: "sw1",
    parentRunId: "run1",
    status: "awaiting_approval",
    goal: "find a better binder",
    scopeJson: "{}",
    planJson: null,
    planRevision: 1,
    approvedAt: null,
    maxAgents: 6,
    concurrency: 2,
    maxRounds: 3,
    round: 0,
    repeatIf,
    errorCode: "",
    createdAt: new Date("2026-11-27T00:00:00Z"),
    startedAt: null,
    endedAt: null,
  } as unknown as Parameters<typeof swarmView>[0];
}

test("swarmView：可求值的 repeat_if 标为 true", () => {
  const view = swarmView(swarmRow("score > 0.8"), [], []);
  assert.equal(view.repeatIf, "score > 0.8");
  assert.equal(view.repeatIfEvaluable, true);
});

test("swarmView：散文 repeat_if 标为 false，但原文不许被改写", () => {
  const prose = "if prediction error is still above 0.75";
  const view = swarmView(swarmRow(prose), [], []);
  assert.equal(view.repeatIfEvaluable, false);
  // 原文要留给批准卡做 title，不能让用户去猜模型当初写了什么。
  assert.equal(view.repeatIf, prose);
});

test("swarmView：没有 repeat_if 时不算「可求值」，也不该触发警告", () => {
  const view = swarmView(swarmRow(""), [], []);
  assert.equal(view.repeatIf, "");
  assert.equal(view.repeatIfEvaluable, false);
});

test("swarmErrorKey：已知码各有归处，未知码不抛", () => {
  assert.equal(swarmErrorKey("run_not_terminal"), "swarm.err.runNotTerminal");
  assert.equal(swarmErrorKey("goal_missing"), "swarm.err.goalMissing");
  assert.equal(swarmErrorKey("swarm_disabled"), "swarm.err.swarmDisabled");
  assert.equal(swarmErrorKey("not_json"), "swarm.err.planRejected");
  assert.equal(swarmErrorKey("schema_invalid"), "swarm.err.planRejected");
  assert.equal(swarmErrorKey("network_error"), "swarm.err.network");
  assert.equal(swarmErrorKey("something_new"), "swarm.err.unknown");
  assert.equal(swarmErrorKey(""), "swarm.err.unknown");
});

test("swarmErrorKey：两种「不可用」不能并成一句", () => {
  // 开关关是用户自己的选择，执行器没配是部署问题；并成一句就会让人去查错的地方。
  assert.notEqual(swarmErrorKey("swarm_disabled"), swarmErrorKey("runner_unavailable"));
  // 但 runner_unavailable 与 decompose_unavailable 是同一件事的两个名字。
  assert.equal(swarmErrorKey("decompose_unavailable"), swarmErrorKey("runner_unavailable"));
});

test("新增词条在每种语言里都存在且非空", () => {
  const keys: MessageKey[] = [
    "swarm.dock.noRun",
    "swarm.plan.oneRound",
    "swarm.err.runNotTerminal",
    "swarm.err.goalMissing",
    "swarm.err.swarmDisabled",
    "swarm.err.runnerUnavailable",
    "swarm.err.decomposeFailed",
    "swarm.err.planRejected",
    "swarm.err.agentsOverCap",
    "swarm.err.roundsOutOfRange",
    "swarm.err.planMissing",
    "swarm.err.planUnparsable",
    "swarm.err.network",
    "swarm.err.unknown",
  ];
  for (const { value: locale } of LOCALES) {
    for (const key of keys) {
      const text = MESSAGES[locale][key];
      assert.ok(typeof text === "string" && text.trim().length > 0, `${locale} 缺 ${key}`);
    }
  }
});

test("三种不可用的文案互不相同（中英各查一遍）", () => {
  for (const { value: locale } of LOCALES) {
    const copy = new Set(
      ["swarm.err.swarmDisabled", "swarm.err.runnerUnavailable", "swarm.err.planRejected"].map((key) =>
        MESSAGES[locale][key as MessageKey],
      ),
    );
    assert.equal(copy.size, 3, `${locale} 有两句「不可用」文案重复`);
  }
});

test("dock 的轮询不得回到 setInterval（慢响应会叠加 pump）", () => {
  const source = readFileSync(
    join(process.cwd(), "src/components/swarm/swarm-dock.tsx"),
    "utf8",
  );
  assert.ok(!source.includes("setInterval("), "轮询改回了 setInterval：慢网下会并发踢 pump");
  assert.ok(source.includes("inFlight"), "缺少重入保护 inFlight");
});

test("退避：没推进逐步放大，封顶后不再涨、也不低于基线", () => {
  const steps: number[] = [];
  let delay = POLL_BASE_MS;
  for (let i = 0; i < 12; i += 1) {
    delay = nextPollDelay(delay, false);
    steps.push(delay);
  }
  assert.equal(steps.at(-1), POLL_MAX_MS);
  for (const value of steps) {
    assert.ok(value >= POLL_BASE_MS && value <= POLL_MAX_MS, `越界：${value}`);
    assert.equal(Number.isInteger(value), true, `非整数：${value}`);
  }
  // 单调不减：所有中间步都不该回落到更小的值
  for (let i = 1; i < steps.length; i += 1) {
    assert.ok(steps[i] >= steps[i - 1], "没有推进却缩短了间隔");
  }
});

test("退避：一有推进立刻回基线，不给「已放大」的惯性", () => {
  assert.equal(nextPollDelay(POLL_MAX_MS, true), POLL_BASE_MS);
  assert.equal(nextPollDelay(1234, true), POLL_BASE_MS);
});

function viewLike(overrides: Record<string, unknown>) {
  return {
    id: "sw1",
    parentRunId: "run1",
    status: "running",
    round: 1,
    members: [{}, {}],
    ...overrides,
  } as unknown as Parameters<typeof swarmProgressKey>[0];
}

test("推进指纹只认状态/轮次/成员数，字段抖动不算推进", () => {
  const base = viewLike({});
  assert.equal(swarmProgressKey(base), swarmProgressKey(viewLike({})));
  // 无关字段变了（时间戳、错误码、预算）—— 仍是同一拍
  assert.equal(
    swarmProgressKey(base),
    swarmProgressKey(viewLike({ errorCode: "x", maxRounds: 9, startedAt: "2026-11-27T00:00:00Z" })),
  );
  // 三个真维度各自都能触发
  assert.notEqual(swarmProgressKey(base), swarmProgressKey(viewLike({ status: "done" })));
  assert.notEqual(swarmProgressKey(base), swarmProgressKey(viewLike({ round: 2 })));
  assert.notEqual(swarmProgressKey(base), swarmProgressKey(viewLike({ members: [{}, {}, {}] })));
  assert.equal(swarmProgressKey(null), "");
});

test("SwarmDock 有活的调用方（防止面板又变成仓库里的死代码）", () => {
  const shell = readFileSync(
    join(process.cwd(), "src/components/workbench/biomni/task/TaskShell.tsx"),
    "utf8",
  );
  assert.match(shell, /import\s*\{\s*SwarmDock\s*\}\s*from\s*"@\/components\/swarm\/swarm-dock"/);
  assert.match(shell, /<SwarmDock\b/);
});
