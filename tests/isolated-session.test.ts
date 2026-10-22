import { test } from "node:test";
import assert from "node:assert/strict";

import {
  assertIsolationBoundary,
  assertResourceLimitsValid,
  checkpointSessionState,
  assertCheckpointRestorable,
  assertCheckpointScopeMatches,
  shouldRestoreCheckpoint,
  assertCrossProjectAccessDenied,
  assertEscapeProcessCleanup,
  isCheckpointSerializable,
  type IsolationBoundary,
  type SessionCheckpoint,
} from "@/lib/agent/runtime/isolated-session";

/* ------------------------------------------------------------------ *
 * 1. 隔离边界
 * ------------------------------------------------------------------ */

function fullBoundary(): IsolationBoundary {
  return {
    nonRoot: true,
    sourceReadOnly: true,
    referenceReadOnly: true,
    projectScratchIsolated: true,
    credentialsUnreachable: true,
    networkRestricted: true,
    resourceLimited: true,
  };
}

test("六项隔离边界全部满足 → 通过", () => {
  assert.equal(assertIsolationBoundary(fullBoundary()).ok, true);
});

test("缺任意一项隔离边界 → 拒绝（fail-closed）", () => {
  for (const key of [
    "nonRoot",
    "sourceReadOnly",
    "referenceReadOnly",
    "projectScratchIsolated",
    "credentialsUnreachable",
    "networkRestricted",
    "resourceLimited",
  ] as const) {
    const b = fullBoundary();
    (b as Record<string, boolean>)[key] = false;
    const r = assertIsolationBoundary(b);
    assert.equal(r.ok, false, `缺 ${key} 应拒绝`);
    if (!r.ok) assert.match(r.reason, /不能声称沙箱/);
  }
});

test("资源限额非法（零/NaN/负/小数）→ 拒绝", () => {
  assert.equal(assertResourceLimitsValid({ maxMemoryBytes: 0, maxDiskBytes: 1000, maxRuntimeSeconds: 30 }).ok, false);
  assert.equal(assertResourceLimitsValid({ maxMemoryBytes: NaN, maxDiskBytes: 1000, maxRuntimeSeconds: 30 }).ok, false);
  assert.equal(assertResourceLimitsValid({ maxMemoryBytes: 1000, maxDiskBytes: -1, maxRuntimeSeconds: 30 }).ok, false);
  assert.equal(assertResourceLimitsValid({ maxMemoryBytes: 1000, maxDiskBytes: 1000, maxRuntimeSeconds: 1.5 }).ok, false);
});

test("资源限额合法 → 通过", () => {
  assert.equal(assertResourceLimitsValid({ maxMemoryBytes: 1024, maxDiskBytes: 1024, maxRuntimeSeconds: 30 }).ok, true);
});

/* ------------------------------------------------------------------ *
 * 2. 检查点序列化与恢复
 * ------------------------------------------------------------------ */

test("可序列化值判定：JSON 值通过，函数/流/句柄/undefined 拒绝", () => {
  assert.equal(isCheckpointSerializable(null), true);
  assert.equal(isCheckpointSerializable(42), true);
  assert.equal(isCheckpointSerializable("x"), true);
  assert.equal(isCheckpointSerializable([1, "a", { b: 2 }]), true);
  assert.equal(isCheckpointSerializable({ a: 1, b: [2, 3] }), true);
  assert.equal(isCheckpointSerializable(() => {}), false);
  assert.equal(isCheckpointSerializable(Symbol("x")), false);
  assert.equal(isCheckpointSerializable(undefined), false);
  assert.equal(isCheckpointSerializable(Number.NaN), false);
  assert.equal(isCheckpointSerializable(Infinity), false);
});

test("含不可序列化变量的 namespace → 拒绝进入检查点", () => {
  const r = checkpointSessionState("s1", { x: 1, f: () => {} }, 0);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /不可序列化/);
});

test("可序列化 namespace → 成功构建检查点", () => {
  const r = checkpointSessionState("s1", { x: 1, y: "a", z: [1, 2] }, 0);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.checkpoint.sessionId, "s1");
    assert.deepEqual(r.checkpoint.persistedNames, ["x", "y", "z"]);
    assert.equal(r.checkpoint.seq, 0);
  }
});

test("检查点快照深复制：外部修改 namespace 不改已批准快照", () => {
  const ns: Record<string, unknown> = { nested: { deep: [1, 2, 3] } };
  const r = checkpointSessionState("s1", ns, 0);
  assert.equal(r.ok, true);
  if (r.ok) {
    (ns["nested"] as { deep: number[] }).deep.push(999);
    assert.deepEqual((r.checkpoint.snapshot["nested"] as { deep: number[] }).deep, [1, 2, 3]);
  }
});

test("检查点身份绑定：跨会话/跨 owner/跨 project 恢复被拒", () => {
  const cp = checkpointSessionState("A", { x: 1 }, 1, { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
  assert.equal(cp.ok, true);
  if (!cp.ok) return;

  assert.equal(assertCheckpointScopeMatches(cp.checkpoint, { sessionId: "A", ownerId: "u1", projectId: "p1", schemaVersion: 1 }).ok, true);
  assert.equal(assertCheckpointScopeMatches(cp.checkpoint, { sessionId: "B", ownerId: "u1", projectId: "p1", schemaVersion: 1 }).ok, false);
  assert.equal(assertCheckpointScopeMatches(cp.checkpoint, { sessionId: "A", ownerId: "u2", projectId: "p1", schemaVersion: 1 }).ok, false);
  assert.equal(assertCheckpointScopeMatches(cp.checkpoint, { sessionId: "A", ownerId: "u1", projectId: "p2", schemaVersion: 1 }).ok, false);
  assert.equal(assertCheckpointScopeMatches(cp.checkpoint, { sessionId: "A", ownerId: "u1", projectId: "p1", schemaVersion: 2 }).ok, false);
});

test("非法 seq（NaN/负/小数）→ 拒绝", () => {
  assert.equal(checkpointSessionState("s1", { x: 1 }, NaN).ok, false);
  assert.equal(checkpointSessionState("s1", { x: 1 }, -1).ok, false);
  assert.equal(checkpointSessionState("s1", { x: 1 }, 1.5).ok, false);
});

test("重启恢复：缺变量 → 拒绝；全变量在快照 → 通过", () => {
  const base = { sessionId: "s1", ownerId: "u1", projectId: "p1" as string | null, schemaVersion: 1 };
  const cp: SessionCheckpoint = { ...base, persistedNames: ["x", "y"], snapshot: { x: 1 }, seq: 3 };
  const r = assertCheckpointRestorable(cp, ["x", "y"]);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /无法显式恢复/);

  const cp2: SessionCheckpoint = { ...cp, snapshot: { x: 1, y: 2 } };
  assert.equal(assertCheckpointRestorable(cp2, ["x", "y"]).ok, true);
});

test("缺身份字段的旧快照 → assertCheckpointRestorable 拒绝（便利入口不可绕过）", () => {
  const ok = { sessionId: "s1", ownerId: "u1", projectId: "p1" as string | null, schemaVersion: 1, persistedNames: ["x"], snapshot: { x: 1 }, seq: 1 };
  assert.equal(assertCheckpointRestorable({ ...ok, ownerId: undefined }, ["x"]).ok, false);
  assert.equal(assertCheckpointRestorable({ ...ok, ownerId: "" }, ["x"]).ok, false);
  assert.equal(assertCheckpointRestorable({ ...ok, projectId: undefined }, ["x"]).ok, false);
  assert.equal(assertCheckpointRestorable({ ...ok, schemaVersion: undefined }, ["x"]).ok, false);
  assert.equal(assertCheckpointRestorable({ ...ok, schemaVersion: -1 }, ["x"]).ok, false);
  assert.equal(assertCheckpointRestorable({ ...ok, schemaVersion: 1.5 }, ["x"]).ok, false);
});

test("检查点身份完整性：projectId 显式 null 必须与可信 scope 一致", () => {
  const scope = { sessionId: "s1", ownerId: "u1", projectId: "p1" as string | null, schemaVersion: 1 };
  const mk = (projectId: string | null | undefined) => ({ sessionId: "s1", ownerId: "u1", projectId, schemaVersion: 1, persistedNames: [], snapshot: {}, seq: 1 }) as SessionCheckpoint;
  // null 快照 vs 非 null scope → 拒绝
  assert.equal(assertCheckpointScopeMatches(mk(null), scope).ok, false);
  // 非 null 快照 vs null scope → 拒绝
  assert.equal(assertCheckpointScopeMatches(mk("p1"), { ...scope, projectId: null }).ok, false);
  // 双方一致 null → 通过
  assert.equal(assertCheckpointScopeMatches(mk(null), { ...scope, projectId: null }).ok, true);
  // 缺失 projectId → 拒绝（不得退化为跳过）
  assert.equal(assertCheckpointScopeMatches(mk(undefined), scope).ok, false);
  // 缺失 ownerId / schemaVersion → 拒绝
  assert.equal(assertCheckpointScopeMatches({ ...mk("p1"), ownerId: undefined }, scope).ok, false);
  assert.equal(assertCheckpointScopeMatches({ ...mk("p1"), schemaVersion: undefined }, scope).ok, false);
});

test("旧快照不得覆盖新状态：seq 更小不恢复", () => {
  const cp: SessionCheckpoint = { sessionId: "s1", persistedNames: [], snapshot: {}, seq: 2 };
  assert.equal(shouldRestoreCheckpoint(cp, 3), false); // 旧快照（2 <= 3）不恢复
  assert.equal(shouldRestoreCheckpoint(cp, 1), true); // 新快照（2 > 1）可恢复
});

/* ------------------------------------------------------------------ *
 * 3. 跨用户/跨项目访问拒绝
 * ------------------------------------------------------------------ */

test("同 owner 访问 → 通过", () => {
  const r = assertCrossProjectAccessDenied({ ownerId: "u1", targetOwnerId: "u1", mode: "read", path: "/proj/u1/a.py" });
  assert.equal(r.ok, true);
});

test("跨 owner 读/写 → 拒绝", () => {
  const r = assertCrossProjectAccessDenied({ ownerId: "u1", targetOwnerId: "u2", mode: "write", path: "/proj/u2/b.py" });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /跨项目访问被拒绝/);
});

test("空 ownerId 或空 path → 拒绝（fail-closed）", () => {
  assert.equal(assertCrossProjectAccessDenied({ ownerId: "", targetOwnerId: "u2", mode: "read", path: "/a" }).ok, false);
  assert.equal(assertCrossProjectAccessDenied({ ownerId: "u1", targetOwnerId: "u1", mode: "read", path: "  " }).ok, false);
});

/* ------------------------------------------------------------------ *
 * 4. 逃逸后代进程清理
 * ------------------------------------------------------------------ */

test("会话根 + 全部后代（含 detach 孙进程）→ 彻底清理通过", () => {
  // root(10) -> child(20) -> grandchild(30, detach)；全部 alive=false
  const processes = [
    { pid: 10, ppid: 0, alive: false },
    { pid: 20, ppid: 10, alive: false },
    { pid: 30, ppid: 20, alive: false },
    { pid: 99, ppid: 0, alive: true }, // 无关进程
  ];
  const r = assertEscapeProcessCleanup(10, processes);
  assert.equal(r.ok, true);
  assert.deepEqual(r.killed.sort(), [20, 30]);
  assert.equal(r.survivors.length, 0);
});

test("逃逸孙进程仍存活 → 拒绝（detach 双 fork 未被清理）", () => {
  // root(10) 已退出，但 detach 的 grandchild(30) 仍活着
  const processes = [
    { pid: 10, ppid: 0, alive: false },
    { pid: 20, ppid: 10, alive: false },
    { pid: 30, ppid: 20, alive: true }, // 逃逸
  ];
  const r = assertEscapeProcessCleanup(10, processes);
  assert.equal(r.ok, false);
  assert.deepEqual(r.survivors, [30]);
  assert.match(r.reason, /逃逸后代进程未被清理/);
});

test("只杀直接子进程、放过孙进程 → 拒绝（进程树 tear down 不彻底）", () => {
  // 直接子 20 已清理，但孙进程 30/31 仍存活
  const processes = [
    { pid: 10, ppid: 0, alive: false },
    { pid: 20, ppid: 10, alive: false },
    { pid: 30, ppid: 20, alive: true },
    { pid: 31, ppid: 20, alive: true },
  ];
  const r = assertEscapeProcessCleanup(10, processes);
  assert.equal(r.ok, false);
  assert.deepEqual(r.survivors.sort(), [30, 31]);
});

test("非法 pid（NaN/负/小数）→ 拒绝（fail-closed）", () => {
  assert.equal(assertEscapeProcessCleanup(NaN, []).ok, false);
  assert.equal(assertEscapeProcessCleanup(-1, []).ok, false);
  assert.equal(assertEscapeProcessCleanup(10, [{ pid: 1.5, ppid: 0, alive: false }]).ok, false);
  assert.equal(assertEscapeProcessCleanup(10, [{ pid: 20, ppid: -2, alive: false }]).ok, false);
});
