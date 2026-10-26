import { test } from "node:test";
import assert from "node:assert/strict";

import {
  assertGrantValid,
  assertRevokeValid,
  assertScopedAccess,
  auditRbacTrail,
  canGrant,
  satisfies,
  type RbacRole,
  type ProtectedResourceKind,
} from "@/lib/organizations/rbac-contract";

test("层级：platform-admin 可授予 org-admin，反之不可", () => {
  assert.equal(canGrant("platform-admin", "org-admin"), true);
  assert.equal(canGrant("org-admin", "platform-admin"), false);
});

test("同级可授予", () => {
  assert.equal(canGrant("org-admin", "org-admin"), true);
});

test("satisfies 判断角色达标", () => {
  assert.equal(satisfies("org-admin", "member"), true);
  assert.equal(satisfies("member", "org-admin"), false);
});

test("同组织访问通过 scoped 校验", () => {
  const r = assertScopedAccess({
    actor: { userId: "u1", orgId: "org-a", role: "member" },
    resource: { kind: "file", orgId: "org-a", id: "f1" },
  });
  assert.equal(r.ok, true);
});

test("跨组织访问：member 被拒绝", () => {
  const r = assertScopedAccess({
    actor: { userId: "u1", orgId: "org-a", role: "member" },
    resource: { kind: "machine", orgId: "org-b", id: "m1" },
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /跨组织访问 machine/);
});

test("跨组织访问：org-admin 也被拒绝，仅 platform-admin 放行", () => {
  const base = { userId: "u1", orgId: "org-a" };
  const res = { kind: "file" as const, orgId: "org-b", id: "f1" };
  assert.equal(assertScopedAccess({ actor: { ...base, role: "org-admin" }, resource: res }).ok, false);
  assert.equal(assertScopedAccess({ actor: { ...base, role: "platform-admin" }, resource: res }).ok, true);
});

test("授权越权被拒绝：member 不能授予 org-admin", () => {
  const r = assertGrantValid({
    granterUserId: "u1",
    granterRole: "member",
    targetUserId: "u2",
    targetRole: "org-admin",
    orgId: "org-a",
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /授权越权/);
});

test("合法授权通过", () => {
  const r = assertGrantValid({
    granterUserId: "u1",
    granterRole: "org-admin",
    targetUserId: "u2",
    targetRole: "member",
    orgId: "org-a",
  });
  assert.equal(r.ok, true);
});

test("撤销缺原因被拒绝", () => {
  const r = assertRevokeValid({
    revokerUserId: "u1",
    revokerRole: "org-admin",
    targetUserId: "u2",
    revokedRole: "member",
    orgId: "org-a",
    reason: "",
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /缺少原因/);
});

test("撤销越权被拒绝：member 不能撤销 org-admin", () => {
  const r = assertRevokeValid({
    revokerUserId: "u1",
    revokerRole: "member",
    targetUserId: "u2",
    revokedRole: "org-admin",
    orgId: "org-a",
    reason: "违规",
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /撤销越权/);
});

test("合法撤销通过", () => {
  const r = assertRevokeValid({
    revokerUserId: "u1",
    revokerRole: "platform-admin",
    targetUserId: "u2",
    revokedRole: "org-admin",
    orgId: "org-a",
    reason: "违规操作",
  });
  assert.equal(r.ok, true);
});

test("审计账本：全合法事件通过", () => {
  const trail = {
    grants: [
      { granterUserId: "u1", granterRole: "org-admin" as RbacRole, targetUserId: "u2", targetRole: "member" as RbacRole, orgId: "org-a" },
    ],
    revokes: [
      { revokerUserId: "u1", revokerRole: "platform-admin" as RbacRole, targetUserId: "u2", revokedRole: "member" as RbacRole, orgId: "org-a", reason: "离职" },
    ],
  };
  assert.equal(auditRbacTrail(trail).ok, true);
});

test("审计账本：含越权授权则整体失败", () => {
  const trail = {
    grants: [
      { granterUserId: "u1", granterRole: "member" as RbacRole, targetUserId: "u2", targetRole: "org-admin" as RbacRole, orgId: "org-a" },
    ],
    revokes: [],
  };
  const r = auditRbacTrail(trail);
  assert.equal(r.ok, false);
  assert.equal(r.violations.length, 1);
});

test("非法 revokerRole 撤销被拒绝，不 fail-open（阻断回归）", () => {
  const r = assertRevokeValid({
    revokerUserId: "u1",
    revokerRole: "hacker" as unknown as RbacRole,
    targetUserId: "u2",
    revokedRole: "member",
    orgId: "org-a",
    reason: "x",
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /角色非法/);
});

test("非法 granterRole 授权被拒绝（阻断回归）", () => {
  const r = assertGrantValid({
    granterUserId: "u1",
    granterRole: "hacker" as unknown as RbacRole,
    targetUserId: "u2",
    targetRole: "member",
    orgId: "org-a",
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /角色非法/);
});

/* ------------------------------------------------------------------ *
 * 阻断回归：R189 scope 校验缺陷（同 org 在身份/角色/资源校验前放行）
 * ------------------------------------------------------------------ */

test("空 userId + 同 org 不得放行（R189）", () => {
  const r = assertScopedAccess({
    actor: { userId: "", orgId: "org-a", role: "member" },
    resource: { kind: "file", orgId: "org-a", id: "f1" },
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /userId 不能为空/);
});

test("空 orgId + 同 org 不得放行（R189）", () => {
  const r = assertScopedAccess({
    actor: { userId: "u1", orgId: "", role: "member" },
    resource: { kind: "file", orgId: "", id: "f1" },
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /orgId 不能为空/);
});

test("非法 role + 同 org 不得放行（R189）", () => {
  const r = assertScopedAccess({
    actor: { userId: "u1", orgId: "org-a", role: "super" as unknown as RbacRole },
    resource: { kind: "file", orgId: "org-a", id: "f1" },
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /非法角色/);
});

test("空 resource id + 同 org 不得放行（R189）", () => {
  const r = assertScopedAccess({
    actor: { userId: "u1", orgId: "org-a", role: "member" },
    resource: { kind: "machine", orgId: "org-a", id: "" },
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /资源标识缺失/);
});

test("非法 resource kind + 同 org 不得放行（R189）", () => {
  const r = assertScopedAccess({
    actor: { userId: "u1", orgId: "org-a", role: "member" },
    resource: { kind: "bucket" as unknown as ProtectedResourceKind, orgId: "org-a", id: "b1" },
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /非法资源种类/);
});

test("空 resource.orgId + 同 org 不得放行（R189）", () => {
  const r = assertScopedAccess({
    actor: { userId: "u1", orgId: "org-a", role: "member" },
    resource: { kind: "id", orgId: "", id: "i1" },
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /资源归属组织缺失/);
});
