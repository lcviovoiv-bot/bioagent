/**
 * A04-W3b —— 侧栏子任务计数（对齐 INV-02 §1 E1-12 / §4 第 9 条）。
 *
 * `total = descendant_count ?? child_count`、`active = active_descendant_count ??
 * active_child_count`。回落顺序是**内容**而不是风格问题：老会话只有 `child_count`，
 * 一旦把这个"直接子会话数"当总数，一个 60 成员的 swarm 会在侧栏显示成 9。
 *
 * 用 `??` 不用 `||`：`descendant_count: 0` 是"确实没有后代"这个事实，`||` 会把它
 * 当成缺省然后回落到 `child_count` —— 一份刚建好、还没派发的 swarm 会显示成
 * "有 1 个直接子会话"，然后一直停在那里。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { childTasksProgress, descendantCounts } from "../../src/lib/agent/swarm/child-counts";

test("descendant_count 优先，缺失才回落到 child_count", () => {
  assert.deepEqual(descendantCounts({ descendant_count: 60, child_count: 9 }), { total: 60, active: 0 });
  assert.deepEqual(descendantCounts({ child_count: 9 }), { total: 9, active: 0 });
});

test("0 是事实，不是缺省：descendant_count=0 不回落到 child_count", () => {
  assert.deepEqual(descendantCounts({ descendant_count: 0, child_count: 1 }), { total: 0, active: 0 });
});

test("active 同样按 active_descendant_count → active_child_count 回落", () => {
  assert.deepEqual(descendantCounts({ descendant_count: 60, active_descendant_count: 4, active_child_count: 1 }), {
    total: 60,
    active: 4,
  });
  assert.deepEqual(descendantCounts({ child_count: 9, active_child_count: 2 }), { total: 9, active: 2 });
  assert.deepEqual(descendantCounts({ child_count: 9, active_descendant_count: 0, active_child_count: 2 }), {
    total: 9,
    active: 0,
    // 0 同样是事实：树级活跃数说了 0，就不再拿直接子会话数顶上去。
  });
});

test("脏数据（null / 负数 / NaN / 空）一律当 0，不让侧栏出现 NaN", () => {
  assert.deepEqual(descendantCounts(null), { total: 0, active: 0 });
  assert.deepEqual(descendantCounts({ descendant_count: -3, child_count: 2 }), { total: 2, active: 0 });
  assert.deepEqual(descendantCounts({ descendant_count: Number.NaN }), { total: 0, active: 0 });
  assert.deepEqual(descendantCounts({}), { total: 0, active: 0 });
});

test("childTasksProgress：done = total - active，下限 0；0 个不显示", () => {
  assert.deepEqual(childTasksProgress({ descendant_count: 10, active_descendant_count: 3 }), {
    done: 7,
    total: 10,
    active: 3,
    visible: true,
  });
  // 两个数来自不同查询，短暂不一致是真实存在的：active 比 total 大时 done 夹到 0，
  // 但仍然如实报 total/active，不掩盖。
  assert.deepEqual(childTasksProgress({ descendant_count: 2, active_descendant_count: 3 }), {
    done: 0,
    total: 2,
    active: 3,
    visible: true,
  });
  assert.deepEqual(childTasksProgress({}), { done: 0, total: 0, active: 0, visible: false });
  assert.deepEqual(childTasksProgress(null), { done: 0, total: 0, active: 0, visible: false });
});
