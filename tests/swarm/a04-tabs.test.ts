/**
 * A04-W3 —— 右栏 tab 账本（对齐 INV-02 §1 E1-11 / §4 第 7 条）。
 *
 * 钉住四件事：
 *   1. tab 类型全集包含 `swarm-file`，且与上游顺序一致；
 *   2. `swarm-file` 的去重键是 `contentProps.swarmFile.key`（缺 key 就拒绝，不静默）；
 *   3. 单任务上限 20；超限时淘汰最旧的非固定 tab，并把"淘汰了谁"显式返回；
 *      全是固定 tab 时返回明确失败（不偷偷关掉用户钉住的面板）；
 *   4. sessionStorage 键是 `phylo-task-tabs`，脏数据不进渲染，SSR 不抛。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_TABS_PER_TASK,
  TASK_TABS_STORAGE_KEY,
  TASK_TAB_TYPES,
  closeTab,
  findExistingTab,
  openTab,
  parseStoredTabs,
  readStoredTabs,
  tabDedupeKey,
  writeStoredTabs,
  type TaskTab,
  type TaskTabsStorage,
} from "../../src/lib/agent/swarm/task-tabs";

function fakeStorage(initial?: Record<string, string>): TaskTabsStorage & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

test("tab 类型全集：九种上游类型 + swarm-file，顺序不变", () => {
  assert.deepEqual(
    [...TASK_TAB_TYPES],
    [
      "plan",
      "notes",
      "started-tasks",
      "file-preview",
      "trace-detail",
      "report",
      "webpage",
      "app",
      "pipeline-progress",
      "swarm-file",
    ],
  );
  assert.equal(MAX_TABS_PER_TASK, 20);
  assert.equal(TASK_TABS_STORAGE_KEY, "phylo-task-tabs");
});

test("swarm-file 的去重键是 contentProps.swarmFile.key", () => {
  const tab = { type: "swarm-file" as const, contentProps: { swarmFile: { key: "out/fig1.png" } } };
  assert.equal(tabDedupeKey(tab), "out/fig1.png");
  assert.equal(tabDedupeKey({ type: "swarm-file", contentProps: { swarmFile: { key: "" } } }), null);
  assert.equal(tabDedupeKey({ type: "swarm-file", contentProps: {} }), null);
});

test("findExistingTab：类型必须先一致，再比 key", () => {
  const tabs: TaskTab[] = [
    { id: "t1", type: "file-preview", contentProps: { fileId: "out/fig1.png" } },
    { id: "t2", type: "swarm-file", contentProps: { swarmFile: { key: "out/fig1.png" } } },
  ];
  assert.equal(findExistingTab(tabs, "swarm-file", "out/fig1.png")?.id, "t2");
  assert.equal(findExistingTab(tabs, "file-preview", "out/fig1.png")?.id, "t1");
  assert.equal(findExistingTab(tabs, "swarm-file", "out/other.png"), null);
  assert.equal(findExistingTab(tabs, "swarm-file", ""), null);
});

test("openTab：同一个 swarm-file 打开两次只有一份", () => {
  const first = openTab([], { type: "swarm-file", contentProps: { swarmFile: { key: "a.csv" } } });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.added, true);
  const second = openTab(first.tabs, { type: "swarm-file", contentProps: { swarmFile: { key: "a.csv" } } });
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.equal(second.added, false);
  assert.equal(second.tabs.length, 1);
});

test("openTab：缺去重键直接失败，不产生无法去重的 tab", () => {
  const outcome = openTab([], { type: "swarm-file", contentProps: { swarmFile: { key: "" } } });
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.code, "missing_dedupe_key");
  assert.deepEqual(outcome.tabs, []);
});

test("openTab：满 20 时淘汰最旧的非固定 tab，并说明淘汰了谁", () => {
  const tabs: TaskTab[] = Array.from({ length: MAX_TABS_PER_TASK }, (_, index) => ({
    id: `tab-${index}`,
    type: "notes" as const,
    contentProps: { key: `k-${index}` },
  }));
  const outcome = openTab(tabs, { type: "report", contentProps: { key: "final" } });
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.tabs.length, MAX_TABS_PER_TASK);
  assert.equal(outcome.evicted?.id, "tab-0", "最旧的那个（数组头）被淘汰");
  assert.equal(outcome.tab.id, "report:final");
  assert.equal(outcome.tabs[outcome.tabs.length - 1].id, "report:final");
});

test("openTab：固定 tab 不参与淘汰；全是固定 tab 时明确失败", () => {
  const pinned: TaskTab[] = Array.from({ length: MAX_TABS_PER_TASK }, (_, index) => ({
    id: `pin-${index}`,
    type: "plan" as const,
    pinned: true,
    contentProps: { key: `p-${index}` },
  }));
  const outcome = openTab(pinned, { type: "report", contentProps: { key: "final" } });
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.code, "tab_limit_all_pinned");
  assert.equal(outcome.tabs.length, MAX_TABS_PER_TASK, "失败时账本不变");
});

test("openTab：固定 tab 在中间也不淘汰它，先淘汰更早的非固定 tab", () => {
  const tabs: TaskTab[] = [
    { id: "free-1", type: "notes", contentProps: { key: "n1" } },
    { id: "pin-1", type: "plan", pinned: true, contentProps: { key: "p1" } },
    ...Array.from({ length: MAX_TABS_PER_TASK - 2 }, (_, index) => ({
      id: `free-${index + 2}`,
      type: "notes" as const,
      contentProps: { key: `n${index + 2}` },
    })),
  ];
  const outcome = openTab(tabs, { type: "report", contentProps: { key: "final" } });
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.evicted?.id, "free-1");
  assert.ok(outcome.tabs.some((tab) => tab.id === "pin-1"));
});

test("closeTab 按 id 移除", () => {
  const tabs: TaskTab[] = [{ id: "a", type: "notes", contentProps: {} }];
  assert.deepEqual(closeTab(tabs, "a"), []);
  assert.deepEqual(closeTab(tabs, "zzz"), tabs);
});

test("parseStoredTabs：脏数据被丢掉，不让半份数据进渲染", () => {
  assert.deepEqual(parseStoredTabs("not json"), []);
  assert.deepEqual(parseStoredTabs('{"a":1}'), []);
  const mixed = JSON.stringify([
    { id: "ok", type: "swarm-file", contentProps: { swarmFile: { key: "k" } } },
    { id: "bad-type", type: "nonsense", contentProps: {} },
    { type: "notes", contentProps: {} },
    null,
  ]);
  const tabs = parseStoredTabs(mixed);
  assert.equal(tabs.length, 1);
  assert.equal(tabs[0].id, "ok");
});

test("sessionStorage 读写：按任务分区，SSR（无 storage）不抛", () => {
  const storage = fakeStorage();
  const tabs: TaskTab[] = [{ id: "swarm-file:k", type: "swarm-file", contentProps: { swarmFile: { key: "k" } } }];
  assert.equal(writeStoredTabs("task-1", tabs, storage), true);
  assert.deepEqual(readStoredTabs("task-1", storage), tabs);
  assert.deepEqual(readStoredTabs("task-2", storage), []);
  assert.ok(storage.data.has(TASK_TABS_STORAGE_KEY));

  // 第二个任务写进去不能覆盖第一个。
  writeStoredTabs("task-2", [{ id: "plan:x", type: "plan", contentProps: { key: "x" } }], storage);
  assert.equal(readStoredTabs("task-1", storage).length, 1);
  assert.equal(readStoredTabs("task-2", storage).length, 1);

  // SSR / 隐私模式：storage 为 null 时读空、写失败但绝不抛。
  assert.deepEqual(readStoredTabs("task-1", null), []);
  assert.equal(writeStoredTabs("task-1", tabs, null), false);
});

test("写入时也夹到 20 上限", () => {
  const storage = fakeStorage();
  const many: TaskTab[] = Array.from({ length: 30 }, (_, index) => ({
    id: `t-${index}`,
    type: "notes",
    contentProps: { key: `k-${index}` },
  }));
  writeStoredTabs("task", many, storage);
  assert.equal(readStoredTabs("task", storage).length, MAX_TABS_PER_TASK);
});
