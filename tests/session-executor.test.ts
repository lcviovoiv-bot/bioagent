import { test } from "node:test";
import assert from "node:assert/strict";

import {
  SessionExecutor,
  isSerializable,
  type SessionProcess,
} from "@/lib/agent/runtime/session-executor";

/* ------------------------------------------------------------------ *
 * 可序列化判定
 * ------------------------------------------------------------------ */

test("可序列化值：null/boolean/number/string/数组/纯对象", () => {
  assert.equal(isSerializable(null), true);
  assert.equal(isSerializable(true), true);
  assert.equal(isSerializable(3.14), true);
  assert.equal(isSerializable("x"), true);
  assert.equal(isSerializable([1, "a", null]), true);
  assert.equal(isSerializable({ a: 1, b: { c: 2 } }), true);
});

test("不可序列化值：function/symbol/bigint/undefined/NaN/Infinity/宿主对象", () => {
  assert.equal(isSerializable(undefined), false);
  assert.equal(isSerializable(() => {}), false);
  assert.equal(isSerializable(Symbol("x")), false);
  assert.equal(isSerializable(1n), false);
  assert.equal(isSerializable(NaN), false);
  assert.equal(isSerializable(Infinity), false);
  assert.equal(isSerializable(new Date()), false);
});

/* ------------------------------------------------------------------ *
 * namespace 跨块持久
 * ------------------------------------------------------------------ */

test("Python 跨块变量持久：两次 executePythonBlock 累积 namespace", () => {
  const ex = new SessionExecutor("s1");
  assert.equal(ex.executePythonBlock([{ name: "df", value: { rows: 100 } }]).ok, true);
  assert.equal(ex.executePythonBlock([{ name: "model", value: "linear" }]).ok, true);
  assert.equal(ex.namespace["df"].rows, 100);
  assert.equal(ex.namespace["model"], "linear");
});

test("不可序列化变量禁止跨块持久", () => {
  const ex = new SessionExecutor("s1");
  const r = ex.executePythonBlock([{ name: "fn", value: () => {} }]);
  assert.equal(r.ok, false);
});

test("空变量名拒绝", () => {
  const ex = new SessionExecutor("s1");
  assert.equal(ex.executePythonBlock([{ name: "  ", value: 1 }]).ok, false);
});

/* ------------------------------------------------------------------ *
 * 跨语言文件交接
 * ------------------------------------------------------------------ */

test("Python → R 文件交接，R 读取前有交接记录 → 通过", () => {
  const ex = new SessionExecutor("s1");
  assert.equal(
    ex.handoffFile({ name: "counts.tsv", writtenBy: "python", readBy: "r" }).ok,
    true,
  );
  assert.equal(ex.assertHandoffPresent("counts.tsv", "r").ok, true);
});

test("R 读取无交接记录（谎称继承 Python 内存）→ 拒绝", () => {
  const ex = new SessionExecutor("s1");
  const r = ex.assertHandoffPresent("counts.tsv", "r");
  assert.equal(r.ok, false);
});

test("同语言间文件交接 → 拒绝（应共享内存）", () => {
  const ex = new SessionExecutor("s1");
  assert.equal(
    ex.handoffFile({ name: "x", writtenBy: "python", readBy: "python" }).ok,
    false,
  );
});

/* ------------------------------------------------------------------ *
 * 检查点与恢复
 * ------------------------------------------------------------------ */

test("检查点只存可序列化状态，seq 单调递增", () => {
  const ex = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
  ex.executePythonBlock([{ name: "a", value: 1 }]);
  const c1 = ex.checkpoint();
  assert.equal(c1.ok, true);
  if (c1.ok) {
    assert.equal(c1.checkpoint.seq, 1);
    assert.equal(c1.checkpoint.snapshot.a, 1);
    assert.equal(c1.checkpoint.ownerId, "u1");
    assert.equal(c1.checkpoint.projectId, "p1");
    assert.equal(c1.checkpoint.schemaVersion, 1);
  }
});

// CTRL-214-checkpoint-creation：不带完整 scope 构造的执行器不得生成可恢复检查点。
test("无 scope 执行器 checkpoint → 拒绝（不得生成 restore 必然拒绝的 checkpoint）", () => {
  const ex = new SessionExecutor("s1"); // 未带 scope
  ex.executePythonBlock([{ name: "a", value: 1 }]);
  const c = ex.checkpoint();
  assert.equal(c.ok, false);
  if (!c.ok) assert.match(c.reason, /完整 scope|scope/);
});

test("不完整 scope（空 owner / 非法版本）执行器 checkpoint → 拒绝", () => {
  const exEmptyOwner = new SessionExecutor("s1", { ownerId: "", projectId: "p1", schemaVersion: 1 });
  exEmptyOwner.executePythonBlock([{ name: "a", value: 1 }]);
  assert.equal(exEmptyOwner.checkpoint().ok, false);

  const exBadVer = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: -1 });
  exBadVer.executePythonBlock([{ name: "a", value: 1 }]);
  assert.equal(exBadVer.checkpoint().ok, false);
});

// QC-01R3：projectId 运行时不接受数字/对象/数组等坏类型，也不能靠默认值冒充完整 scope。
test("projectId 坏类型执行器 checkpoint → 拒绝（运行时校验，不能只靠 TS 签名）", () => {
  // @ts-expect-error projectId 被 JS 调用方传成数字 42
  const exNum = new SessionExecutor("s1", { ownerId: "u1", projectId: 42, schemaVersion: 1 });
  exNum.executePythonBlock([{ name: "a", value: 1 }]);
  assert.equal(exNum.checkpoint().ok, false);

  // @ts-expect-error projectId 传成对象
  const exObj = new SessionExecutor("s1", { ownerId: "u1", projectId: {}, schemaVersion: 1 });
  assert.equal(exObj.checkpoint().ok, false);

  // 缺 projectId（undefined）：不能靠 ?? null 冒充“显式无项目”
  // @ts-expect-error projectId 缺失
  const exMissing = new SessionExecutor("s1", { ownerId: "u1", schemaVersion: 1 });
  exMissing.executePythonBlock([{ name: "a", value: 1 }]);
  assert.equal(exMissing.checkpoint().ok, false);

  // 缺 schemaVersion（undefined）：不能靠 ?? 常量冒充完整可信版本
  // @ts-expect-error schemaVersion 缺失
  const exMissingVer = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1" });
  exMissingVer.executePythonBlock([{ name: "a", value: 1 }]);
  assert.equal(exMissingVer.checkpoint().ok, false);
});

test("显式合法 projectId:null 执行器 checkpoint → 正常通过", () => {
  const ex = new SessionExecutor("s1", { ownerId: "u1", projectId: null, schemaVersion: 1 });
  ex.executePythonBlock([{ name: "a", value: 1 }]);
  const c = ex.checkpoint();
  assert.equal(c.ok, true);
  if (c.ok) assert.equal(c.checkpoint.projectId, null);
});

test("重启恢复：seq 更新的检查点被接受", () => {
  const ex = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
  ex.executePythonBlock([{ name: "a", value: 1 }]);
  const c1 = ex.checkpoint();
  assert.equal(c1.ok, true);
  if (c1.ok) {
    // 模拟重启：新执行器用旧检查点恢复
    const ex2 = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
    const r = ex2.restore(c1.checkpoint);
    assert.equal(r.ok, true);
    assert.equal(ex2.namespace["a"], 1);
  }
});

test("旧快照禁止回滚新状态（seq 不更新）", () => {
  const ex = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
  ex.executePythonBlock([{ name: "a", value: 1 }]);
  const c1 = ex.checkpoint(); // seq=1
  assert.equal(c1.ok, true);
  if (c1.ok) {
    ex.executePythonBlock([{ name: "a", value: 2 }]);
    const c2 = ex.checkpoint(); // seq=2
    assert.equal(c2.ok, true);
    if (c2.ok) {
      // 用 seq=1 的旧快照回滚 seq=2 的状态 → 拒绝
      const r = ex.restore(c1.checkpoint);
      assert.equal(r.ok, false);
      assert.equal(ex.namespace["a"], 2); // 状态未被回滚
    }
  }
});

/* ------------------------------------------------------------------ *
 * 检查点身份绑定与防御性复制（CTRL-198-restore）
 * ------------------------------------------------------------------ */

test("跨会话恢复拒绝：A 的检查点不能恢复进 B", () => {
  const a = new SessionExecutor("A", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
  a.executePythonBlock([{ name: "x", value: 1 }]);
  const c = a.checkpoint();
  assert.equal(c.ok, true);
  if (c.ok) {
    const b = new SessionExecutor("B", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
    const r = b.restore(c.checkpoint);
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.reason, /会话/);
  }
});

test("跨 owner 恢复拒绝", () => {
  const a = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
  a.executePythonBlock([{ name: "x", value: 1 }]);
  const c = a.checkpoint();
  assert.equal(c.ok, true);
  if (c.ok) {
    const b = new SessionExecutor("s1", { ownerId: "u2", projectId: "p1", schemaVersion: 1 });
    const r = b.restore(c.checkpoint);
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.reason, /owner/);
  }
});

test("跨 project 恢复拒绝", () => {
  const a = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
  a.executePythonBlock([{ name: "x", value: 1 }]);
  const c = a.checkpoint();
  assert.equal(c.ok, true);
  if (c.ok) {
    const b = new SessionExecutor("s1", { ownerId: "u1", projectId: "p2", schemaVersion: 1 });
    const r = b.restore(c.checkpoint);
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.reason, /project/);
  }
});

test("契约版本不一致拒绝", () => {
  const a = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
  a.executePythonBlock([{ name: "x", value: 1 }]);
  const c = a.checkpoint();
  assert.equal(c.ok, true);
  if (c.ok) {
    const b = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: 2 });
    const r = b.restore(c.checkpoint);
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.reason, /版本/);
  }
});

test("缺身份字段的旧快照 → restore 拒绝（不得退化为跳过校验）", () => {
  const a = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
  a.executePythonBlock([{ name: "x", value: 1 }]);
  const c = a.checkpoint();
  assert.equal(c.ok, true);
  if (!c.ok) return;
  const b = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
  // 主控实测反例：缺 owner/project/schema 的旧快照此前被接受（ok:true）
  assert.equal(b.restore({ ...c.checkpoint, ownerId: undefined }).ok, false);
  assert.equal(b.restore({ ...c.checkpoint, ownerId: "" }).ok, false);
  assert.equal(b.restore({ ...c.checkpoint, projectId: undefined }).ok, false);
  assert.equal(b.restore({ ...c.checkpoint, schemaVersion: undefined }).ok, false);
  assert.equal(b.restore({ ...c.checkpoint, schemaVersion: -1 }).ok, false);
  // 未受影响：完整快照仍可恢复（用更高 seq 避免旧快照回滚拒绝干扰）
  assert.equal(b.restore({ ...c.checkpoint, seq: c.checkpoint.seq + 1 }).ok, true);
});

test("projectId 显式 null 必须与执行器 scope 一致", () => {
  const a = new SessionExecutor("s1", { ownerId: "u1", projectId: null, schemaVersion: 1 });
  a.executePythonBlock([{ name: "x", value: 1 }]);
  const c = a.checkpoint();
  assert.equal(c.ok, true);
  if (!c.ok) return;
  const withProject = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
  assert.equal(withProject.restore({ ...c.checkpoint, seq: c.checkpoint.seq + 1 }).ok, false);
  const nullProject = new SessionExecutor("s1", { ownerId: "u1", projectId: null, schemaVersion: 1 });
  assert.equal(nullProject.restore({ ...c.checkpoint, seq: c.checkpoint.seq + 1 }).ok, true);
});

test("快照深复制：恢复后篡改 namespace 不改已批准检查点", () => {
  const ex = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
  ex.executePythonBlock([{ name: "nested", value: { deep: [1, 2, 3] } }]);
  const c = ex.checkpoint();
  assert.equal(c.ok, true);
  if (c.ok) {
    // 检查点之后，外部继续修改原对象引用
    const nested = (ex.namespace["nested"] as { deep: number[] });
    nested.deep.push(999);
    // 已批准的检查点快照不应受影响
    const snap = c.checkpoint.snapshot["nested"] as { deep: number[] };
    assert.deepEqual(snap.deep, [1, 2, 3]);
  }
});

test("快照深复制：恢复后修改恢复态不反向污染检查点", () => {
  const src = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
  src.executePythonBlock([{ name: "nested", value: { deep: [1, 2] } }]);
  const c = src.checkpoint();
  assert.equal(c.ok, true);
  if (c.ok) {
    const ex2 = new SessionExecutor("s1", { ownerId: "u1", projectId: "p1", schemaVersion: 1 });
    const r = ex2.restore(c.checkpoint);
    assert.equal(r.ok, true);
    const nested = (ex2.namespace["nested"] as { deep: number[] });
    nested.deep.push(777);
    assert.deepEqual((c.checkpoint.snapshot["nested"] as { deep: number[] }).deep, [1, 2]);
  }
});

/* ------------------------------------------------------------------ *
 * 结构化捕获
 * ------------------------------------------------------------------ */

test("合法捕获 → 通过", () => {
  const ex = new SessionExecutor("s1");
  assert.equal(
    ex.validateCapture({ stdout: "", stderr: "", exitCode: 0, elapsedMs: 120 }).ok,
    true,
  );
});

test("非法 exitCode / elapsedMs → 拒绝", () => {
  const ex = new SessionExecutor("s1");
  assert.equal(ex.validateCapture({ stdout: "", stderr: "", exitCode: -1, elapsedMs: 0 }).ok, false);
  assert.equal(ex.validateCapture({ stdout: "", stderr: "", exitCode: 0, elapsedMs: -5 }).ok, false);
});

/* ------------------------------------------------------------------ *
 * 进程树清理
 * ------------------------------------------------------------------ */

test("进程树 BFS 清理：detach 孙进程也被清理", () => {
  const ex = new SessionExecutor("s1");
  const procs: SessionProcess[] = [
    { pid: 1, ppid: 0, alive: true },   // 会话根
    { pid: 2, ppid: 1, alive: true },   // 直接子
    { pid: 3, ppid: 2, alive: true },   // 孙（嵌套）
    { pid: 4, ppid: 1, alive: true },   // detach 子（双 fork 逃逸）
  ];
  ex.recordProcesses(procs);
  const r = ex.cleanupProcessTree(1);
  assert.equal(r.ok, false); // 有幸存者（未标记 killed）
  assert.ok(r.survivors.includes(2));
  assert.ok(r.survivors.includes(3));
  assert.ok(r.survivors.includes(4));
});

test("全部后代已终止 → 清理成功", () => {
  const ex = new SessionExecutor("s1");
  ex.recordProcesses([
    { pid: 1, ppid: 0, alive: false },
    { pid: 2, ppid: 1, alive: false },
    { pid: 3, ppid: 2, alive: false },
  ]);
  const r = ex.cleanupProcessTree(1);
  assert.equal(r.ok, true);
  assert.equal(r.survivors.length, 0);
  assert.equal(r.killed.length, 2); // pid 2, 3
});

test("非法 pid → 拒绝记录", () => {
  const ex = new SessionExecutor("s1");
  assert.equal(ex.recordProcesses([{ pid: -1, ppid: 0, alive: true }]).ok, false);
});
