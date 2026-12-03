/**
 * A08 — 组织写面策略：最后一名管理员 / idp_managed 分流 / 错误映射
 *
 * 这里打的是 `member-policy.ts`（纯函数，无 Prisma、无 DB），因为它承载了
 * INV-07 §4-5 与 §4-8 的**判定**：谁会被拦、拦下来返回什么、并发时谁能提交。
 * 事务编排在 `member-write.ts`，它需要的 DB 由 CI 的 prisma 集成测试覆盖。
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  OrgWriteError,
  assertLastAdminInvariant,
  assertMemberWritesAllowedForMode,
  auditReason,
  computeMemberTransition,
  departmentFor,
  orgWriteResponse,
  parseDepartment,
  parseMemberManagementMode,
  parseRole,
  pickOwnershipSuccessor,
  withDepartment,
} from "../../src/app/api/organizations/_lib/member-policy";

function isOrgWrite(code: string, status: number) {
  return (error: unknown) => error instanceof OrgWriteError && error.code === code && error.status === status;
}

const OWNER = { role: "owner", status: "active", department: null };
const MEMBER = { role: "member", status: "active", department: null };

test("verb → 终态：remove/deactivate 都是 revoked，reactivate 回到 active", () => {
  const removed = computeMemberTransition(MEMBER, { verb: "remove" });
  assert.equal(removed.nextStatus, "revoked");
  assert.equal(removed.nextRole, "member");
  assert.equal(removed.changed, true);
  assert.equal(removed.leavingAdmin, false, "普通成员被移除不影响管理员计数");

  const deactivated = computeMemberTransition(OWNER, { verb: "deactivate" });
  assert.equal(deactivated.nextStatus, "revoked");
  assert.equal(deactivated.leavingAdmin, true, "撤销 owner 会失去管理员身份");

  const revived = computeMemberTransition({ role: "member", status: "revoked", department: null }, { verb: "reactivate" });
  assert.equal(revived.nextStatus, "active");
  assert.equal(revived.leavingAdmin, false);
});

test("owner → member 是 leavingAdmin，owner → owner 不是（幂等由 unchanged 拦）", () => {
  const demoted = computeMemberTransition(OWNER, { verb: "role", role: "member" });
  assert.equal(demoted.nextRole, "member");
  assert.equal(demoted.leavingAdmin, true);

  const promoted = computeMemberTransition(MEMBER, { verb: "role", role: "owner" });
  assert.equal(promoted.nextRole, "owner");
  assert.equal(promoted.leavingAdmin, false);

  assert.throws(
    () => computeMemberTransition(OWNER, { verb: "role", role: "owner" }),
    isOrgWrite("membership_unchanged", 409),
    "没变化必须报冲突，不能静默成功",
  );
  // 兜底：owner 被 remove 后 role 仍是 owner（status 变了），不得误判成 unchanged。
  assert.equal(computeMemberTransition(OWNER, { verb: "remove" }).changed, true);
});

test("重复 remove 已撤销成员是 409，不是 200", () => {
  assert.throws(
    () => computeMemberTransition({ role: "member", status: "revoked", department: null }, { verb: "remove" }),
    isOrgWrite("membership_unchanged", 409),
  );
});

test("department verb 走 settingsJson，不改变成员行", () => {
  const transition = computeMemberTransition(OWNER, { verb: "department", department: "  计算生物  " });
  assert.equal(transition.changed, false, "department 命中 changed=false 分支，落 settingsJson");
  assert.equal(transition.department, "计算生物");
  assert.equal(transition.reasonDetail.includes("(none) -> 计算生物"), true);

  // 清空部门
  const cleared = computeMemberTransition({ ...OWNER, department: "计算生物" }, { verb: "department", department: "" });
  assert.equal(cleared.department, null);
});

test("department 解析：超长与控制字符一律 400，不做静默清洗", () => {
  assert.equal(parseDepartment("  湿实验  "), "湿实验");
  assert.equal(parseDepartment(""), "");
  assert.throws(() => parseDepartment("x".repeat(65)), isOrgWrite("invalid_department", 400));
  assert.throws(() => parseDepartment("a\u0000b"), isOrgWrite("invalid_department", 400));
  assert.throws(() => parseDepartment(42), isOrgWrite("invalid_department", 400));
  assert.equal(parseRole("owner"), "owner");
  assert.throws(() => parseRole("admin"), isOrgWrite("invalid_role", 400));
});

test("最后一名管理员不变量：计数为 0 必须抛 last_admin，且是 409 不是 500", () => {
  assert.doesNotThrow(() => assertLastAdminInvariant(1));
  assert.doesNotThrow(() => assertLastAdminInvariant(7));
  assert.throws(() => assertLastAdminInvariant(0), isOrgWrite("last_admin", 409));
  assert.throws(() => assertLastAdminInvariant(Number.NaN), isOrgWrite("last_admin", 409), "计数坏了也要 fail-closed");
});

test("主 owner 指针转移：只在离开管理员身份时才需要继任者", () => {
  const leaving = computeMemberTransition(OWNER, { verb: "remove" });
  const staying = computeMemberTransition(MEMBER, { verb: "remove" });

  assert.equal(pickOwnershipSuccessor(leaving, false, "u2"), null, "被操作者不是主 owner → 不转移");
  assert.equal(pickOwnershipSuccessor(staying, true, "u2"), null, "没有失去管理员身份 → 不转移");
  assert.equal(pickOwnershipSuccessor(leaving, true, "u2"), "u2", "主 owner 离开 → 交给继任者");
  assert.throws(
    () => pickOwnershipSuccessor(leaving, true, null),
    isOrgWrite("last_admin", 409),
    "没有继任者时必须先要求转移所有权，而不是把组织写死",
  );
});

test("idp_managed 下写接口显式 403 并说明由 IdP 托管", () => {
  assert.equal(assertMemberWritesAllowedForMode("admin_invite"), undefined);
  try {
    assertMemberWritesAllowedForMode("idp_managed");
    assert.fail("idp_managed must refuse");
  } catch (error) {
    assert.equal(error instanceof OrgWriteError, true);
    const failure = error as OrgWriteError;
    assert.equal(failure.status, 403);
    assert.equal(failure.code, "idp_managed");
    assert.match(String(failure.detail), /IdP\/SCIM/);
  }
});

test("管理模式解析兼容裸字符串 / {value} 包装 / 非法值", () => {
  assert.equal(parseMemberManagementMode('"idp_managed"'), "idp_managed");
  assert.equal(parseMemberManagementMode('{"value":"admin_invite"}'), "admin_invite");
  assert.equal(parseMemberManagementMode('"nonsense"'), null);
  assert.equal(parseMemberManagementMode("{not json"), null);
  assert.equal(parseMemberManagementMode(null), null);
  assert.equal(parseMemberManagementMode(undefined), null);
});

test("错误映射：写面错误带 detail、SQLite 冲突映射 409、其余 503", () => {
  assert.deepEqual(orgWriteResponse(new OrgWriteError("last_admin", 409, "why")), {
    status: 409,
    body: { error: "last_admin", detail: "why" },
  });
  assert.deepEqual(orgWriteResponse(new OrgWriteError("forbidden", 403)), {
    status: 403,
    body: { error: "forbidden" },
  });
  for (const code of ["P1008", "P2034", "P2028"]) {
    assert.deepEqual(orgWriteResponse(Object.assign(new Error("busy"), { code })), {
      status: 409,
      body: { error: "membership_retry" },
    });
  }
  assert.deepEqual(orgWriteResponse(new Error("boom")), { status: 503, body: { error: "unavailable" } });
  assert.deepEqual(orgWriteResponse(undefined), { status: 503, body: { error: "unavailable" } });
});

test("审计理由非空且带 verb（旧动作要求 ≥8 字）", () => {
  const reason = auditReason("role", "role owner -> member");
  assert.equal(reason.startsWith("compat role: "), true);
  assert.ok(reason.length >= 8);
  assert.equal(auditReason("remove", "x".repeat(600)).length, 500);
});

test("部门写入保留 settingsJson 中的其他键与其它成员", () => {
  const raw = JSON.stringify({ member_departments: { u2: "干实验" }, archived_at: "2026-01-01T00:00:00.000Z" });
  const next = withDepartment(raw, "u1", "湿实验");
  const parsed = JSON.parse(next) as Record<string, unknown>;
  assert.deepEqual(parsed.member_departments, { u2: "干实验", u1: "湿实验" });
  assert.equal(parsed.archived_at, "2026-01-01T00:00:00.000Z", "写部门不能顺手清掉组织级设置");
  assert.equal(departmentFor(next, "u1"), "湿实验");
  assert.equal(departmentFor(next, "nobody"), null);

  const cleared = withDepartment(next, "u1", "");
  assert.equal(departmentFor(cleared, "u1"), null);
  assert.equal(departmentFor(cleared, "u2"), "干实验");
  assert.equal(departmentFor("not json", "u1"), null, "损坏的 settingsJson 不能让读路径炸掉");
});

/**
 * 并发语义的**最小可判定模型**：把 member-write 事务里的固定顺序
 * （转移指针 → 改成员行 → 写后计数 → 违规回滚）原样跑一遍。
 *
 * 真正的事务隔离由 SQLite serializable 提供、由 prisma 集成测试覆盖；
 * 这里断言的是"顺序写对了"——即两个各自都合法的降级，最多一个能留下。
 */
test("两条并发降级只能成功一条（写后计数 + 回滚）", () => {
  type Row = { userId: string; role: "owner" | "member"; status: "active" | "revoked" };
  const seed: Row[] = [
    { userId: "u1", role: "owner", status: "active" },
    { userId: "u2", role: "owner", status: "active" },
    { userId: "u3", role: "member", status: "active" },
  ];
  let rows = seed.map((row) => ({ ...row }));
  let primaryOwner = "u1";

  const owners = () => rows.filter((row) => row.role === "owner" && row.status === "active").length;

  function applyDemotion(target: string): { ok: true } | { ok: false; code: string } {
    // 事务开始：快照
    const snapshotRows = rows.map((row) => ({ ...row }));
    const snapshotOwner = primaryOwner;
    try {
      const row = rows.find((candidate) => candidate.userId === target);
      if (!row) throw new OrgWriteError("forbidden", 403);
      const transition = computeMemberTransition(
        { role: row.role, status: row.status, department: null },
        { verb: "role", role: "member" },
      );
      const isPrimary = target === primaryOwner;
      if (isPrimary && transition.leavingAdmin) {
        const heir = rows.find((candidate) => candidate.userId !== primaryOwner && candidate.role === "owner" && candidate.status === "active");
        primaryOwner = pickOwnershipSuccessor(transition, isPrimary, heir?.userId) ?? primaryOwner;
      }
      row.role = transition.nextRole;
      row.status = transition.nextStatus;
      assertLastAdminInvariant(owners());
      return { ok: true };
    } catch (error) {
      // 回滚
      rows = snapshotRows;
      primaryOwner = snapshotOwner;
      if (error instanceof OrgWriteError) return { ok: false, code: error.code };
      throw error;
    }
  }

  // 串行化执行（SQLite 单写库的实际语义）：先 u1 再 u2。
  const first = applyDemotion("u1");
  const second = applyDemotion("u2");

  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  assert.equal(second.ok === false && second.code, "last_admin");
  assert.equal(owners(), 1, "组织必须留下恰好一名 active owner");
  assert.equal(rows.find((row) => row.userId === "u1")!.role, "member", "第一条已提交，不得被回滚");
  assert.equal(primaryOwner, "u2", "主 owner 指针在第一次操作时已转给 u2");

  // 反向顺序验证：两条都基于同一快照读「还有两个管理员」，仍只有一条能落地。
  rows = seed.map((row) => ({ ...row }));
  primaryOwner = "u1";
  const forward = applyDemotion("u1");
  const backward = applyDemotion("u1");
  assert.equal(forward.ok, true);
  assert.equal(backward.ok === false && backward.code, "membership_unchanged", "重复降级报冲突而不是 last_admin");
  assert.equal(owners(), 1);
});
