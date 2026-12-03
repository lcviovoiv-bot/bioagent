/**
 * A04-W3 —— 轮询层契约（对齐 INV-02 §1 E1-4 / E1-7）。
 *
 * 这张卡最容易"看起来对了其实全错"的部分就是这里：商业版不是 SSE，而是三个
 * React Query 查询按活跃度 `refetchInterval`。测试钉住四件事：
 *   1. 活跃集合恰好是 `{"running","pausing","queued"}`；
 *   2. 三个间隔常量 5s / 10s / 30s；
 *   3. `displayStatus` 的**优先级顺序**（不是"命中任一即可"）；
 *   4. `refetchIntervalFor` 返回 `number | false`（与 `refetchInterval` 同义）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTIVE_STATUSES,
  CHILD_TREE_POLL_INTERVAL_MS,
  CHILDREN_POLL_INTERVAL_MS,
  SWARM_STATUS_LABELS,
  TASK_CHANNEL_POLL_INTERVAL_MS,
  completedBackgroundWork,
  deriveDisplayStatus,
  hasActiveChildren,
  hasBackgroundActivity,
  isActiveStatus,
  isActiveView,
  refetchIntervalFor,
  shouldPollChildTree,
  shouldPollChildren,
  shouldPollTaskChannel,
  statusLabel,
} from "../../src/lib/agent/swarm/polling";

test("活跃集合与三个间隔常量逐字对齐 E1-4", () => {
  assert.deepEqual([...ACTIVE_STATUSES].sort(), ["pausing", "queued", "running"]);
  assert.equal(CHILDREN_POLL_INTERVAL_MS, 5000);
  assert.equal(TASK_CHANNEL_POLL_INTERVAL_MS, 10000);
  assert.equal(CHILD_TREE_POLL_INTERVAL_MS, 30000);
});

test("isActiveStatus 只认三个活跃态", () => {
  for (const status of ["running", "pausing", "queued"]) assert.equal(isActiveStatus(status), true, status);
  for (const status of ["completed", "error", "paused", "pending", "", "RUNNING"]) {
    assert.equal(isActiveStatus(status), false, status);
  }
  assert.equal(isActiveStatus(null), false);
  assert.equal(isActiveStatus(undefined), false);
});

test("hasActiveChildren：已活跃的会话不再看子会话（避免自锁）", () => {
  assert.equal(hasActiveChildren({ status: "running", active_child_count: 3 }), false);
  assert.equal(hasActiveChildren({ status: "completed", active_child_count: 2 }), true);
  assert.equal(hasActiveChildren({ status: "completed", active_child_count: 0 }), false);
  assert.equal(hasActiveChildren({ status: "completed", waiting_on_agents: true }), true);
  assert.equal(hasActiveChildren({ status: "completed", active_child_count: Number.NaN }), false);
});

test("completedBgWork：只有 completed + 后台活动才算", () => {
  assert.equal(completedBackgroundWork({ status: "completed", background_work: { hpc_jobs: 2 } }), true);
  assert.equal(completedBackgroundWork({ status: "running", background_work: { hpc_jobs: 2 } }), false);
  assert.equal(completedBackgroundWork({ status: "completed", background_work: null }), false);
});

test("hasBackgroundActivity：空对象不算有后台活动", () => {
  assert.equal(hasBackgroundActivity(null), false);
  assert.equal(hasBackgroundActivity({}), false);
  assert.equal(hasBackgroundActivity({ hpc_jobs: [] }), false);
  assert.equal(hasBackgroundActivity({ subagents: ["a"] }), true);
  assert.equal(hasBackgroundActivity({ hpc_jobs: 1 }), true);
});

test("isActiveView = 活跃 || 子会话活跃 || 完成但后台还在跑", () => {
  assert.equal(isActiveView({ status: "running" }), true);
  assert.equal(isActiveView({ status: "completed" }), false);
  assert.equal(isActiveView({ status: "completed", background_work: { processes: 1 } }), true);
  assert.equal(isActiveView({ status: "completed", active_child_count: 1 }), true);
});

test("displayStatus 优先级：awaiting_input 先于 running", () => {
  assert.equal(deriveDisplayStatus({ status: "running", awaiting_input: true }), "awaiting");
  assert.equal(deriveDisplayStatus({ status: "running" }), "running");
});

test("displayStatus：review_status=running 显示 reviewing（科学评审先于 background）", () => {
  assert.equal(deriveDisplayStatus({ status: "queued", review_status: "running" }), "reviewing");
  assert.equal(deriveDisplayStatus({ status: "completed", review_status: "running" }), "reviewing");
  // running 的状态先命中，评审不再抢镜（此时会话确实在跑）。
  assert.equal(deriveDisplayStatus({ status: "running", review_status: "running" }), "running");
});

test("displayStatus：background 排除 error", () => {
  assert.equal(deriveDisplayStatus({ status: "completed", background_activity: { hpc_jobs: 1 } }), "background");
  assert.equal(deriveDisplayStatus({ status: "error", background_activity: { hpc_jobs: 1 } }), "error");
});

test("displayStatus 其余分支：completed/error/paused/pausing/queued/pending", () => {
  assert.equal(deriveDisplayStatus({ status: "completed" }), "done");
  assert.equal(deriveDisplayStatus({ status: "error" }), "error");
  assert.equal(deriveDisplayStatus({ status: "paused" }), "paused");
  assert.equal(deriveDisplayStatus({ status: "pausing" }), "paused");
  assert.equal(deriveDisplayStatus({ status: "queued" }), "queued");
  assert.equal(deriveDisplayStatus({ status: "pending" }), "pending");
  assert.equal(deriveDisplayStatus({ status: "" }), "pending");
});

test("displayStatus 读 session_status 优先于 status", () => {
  assert.equal(deriveDisplayStatus({ status: "queued", session_status: "completed" }), "done");
  assert.equal(deriveDisplayStatus({ status: "completed", session_status: "running" }), "running");
});

test("状态文案表逐字对齐 E1-7 模块 41896", () => {
  assert.deepEqual(SWARM_STATUS_LABELS, {
    awaiting: "Awaiting your input",
    running: "Running",
    reviewing: "Scientific review running",
    background: "Background work running",
    done: "Completed",
    error: "Failed",
    paused: "Paused",
    queued: "Queued",
    pending: "Pending",
  });
  assert.equal(statusLabel("done"), "Completed");
  assert.equal(statusLabel("no-such-status"), "Pending", "未知状态不把裸码印给用户");
});

test("children 轮询：任一页里有活跃子会话才 5s", () => {
  assert.equal(shouldPollChildren([]), false);
  assert.equal(shouldPollChildren([[]]), false);
  assert.equal(shouldPollChildren([[{ status: "completed" }]]), false);
  assert.equal(
    shouldPollChildren([[{ status: "completed" }], [{ status: "running" }]]),
    true,
    "第二页里的活跃会话也算（只看第一页会漏）",
  );
  assert.equal(refetchIntervalFor("children", { pages: [[{ status: "queued" }]] }), 5000);
  assert.equal(refetchIntervalFor("children", { pages: [[{ status: "done" }]] }), false);
});

test("task-channel 轮询：tree_monitor 或 monitors 非空才 10s", () => {
  assert.equal(shouldPollTaskChannel(null), false);
  assert.equal(shouldPollTaskChannel({ tree_monitor: false, monitors: [] }), false);
  assert.equal(shouldPollTaskChannel({ tree_monitor: true, monitors: [] }), true);
  assert.equal(shouldPollTaskChannel({ tree_monitor: false, monitors: [{}] }), true);
  // 上游可能吐对象而不是布尔：非空对象也算开着。
  assert.equal(shouldPollTaskChannel({ tree_monitor: { round: 1 } }), true);
  assert.equal(shouldPollTaskChannel({ tree_monitor: {} }), false);
  assert.equal(
    refetchIntervalFor("task-channel", { tree_monitor: false, monitors: [{ node: "a" }] }),
    10000,
  );
  assert.equal(refetchIntervalFor("task-channel", { tree_monitor: false, monitors: [] }), false);
});

test("child-tree 轮询：根或任一节点活跃才 30s", () => {
  assert.equal(shouldPollChildTree(null), false);
  assert.equal(shouldPollChildTree({ root: { status: "completed" }, nodes: [] }), false);
  assert.equal(shouldPollChildTree({ root: null, nodes: [{ status: "running" }] }), true);
  assert.equal(shouldPollChildTree({ root: { status: "completed", active_child_count: 1 }, nodes: [] }), true);
  assert.equal(refetchIntervalFor("child-tree", { root: { status: "running" }, nodes: [] }), 30000);
  assert.equal(refetchIntervalFor("child-tree", { root: { status: "done" }, nodes: [] }), false);
});
