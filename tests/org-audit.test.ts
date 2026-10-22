import { test } from "node:test";
import assert from "node:assert/strict";

import {
  assertActionAuthorized,
  assertCrossOrgIsolation,
  redactSensitiveFields,
  type Actor,
} from "@/lib/organizations/org-audit";

const actor: Actor = { userId: "u1", orgId: "org-a" };

test("同组织访问通过跨组织隔离门禁", () => {
  const r = assertCrossOrgIsolation({ actor, resourceOrgId: "org-a", resourceId: "r1" });
  assert.equal(r.ok, true);
});

test("跨组织访问被拒绝", () => {
  const r = assertCrossOrgIsolation({ actor, resourceOrgId: "org-b", resourceId: "r1" });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /跨组织访问被拒绝/);
});

test("敏感字段明文被检测为违规并脱敏", () => {
  const r = redactSensitiveFields([{ key: "api_key", value: "sk-live-12345" }]);
  assert.equal(r.violations.length, 1);
  assert.equal(r.redacted[0].value, "[REDACTED]");
});

test("已掩码的敏感字段不记违规", () => {
  const r = redactSensitiveFields([{ key: "password", value: "****" }]);
  assert.equal(r.violations.length, 0);
});

test("非敏感字段原样保留", () => {
  const r = redactSensitiveFields([{ key: "username", value: "alice" }]);
  assert.equal(r.violations.length, 0);
  assert.equal(r.redacted[0].value, "alice");
});

test("多个敏感字段逐个检测", () => {
  const r = redactSensitiveFields([
    { key: "token", value: "raw-token" },
    { key: "secret", value: "[REDACTED]" },
    { key: "note", value: "hello" },
  ]);
  assert.equal(r.violations.length, 1); // 仅 token 明文违规
  assert.equal(r.redacted[0].value, "[REDACTED]");
});

test("manage 需要 org-admin，member 被拒绝", () => {
  const req = { actor, action: "manage" as const, targetOrgId: "org-a" };
  const r = assertActionAuthorized(req, "member");
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /权限不足/);
});

test("manage 用 org-admin 通过", () => {
  const req = { actor, action: "manage" as const, targetOrgId: "org-a" };
  assert.equal(assertActionAuthorized(req, "org-admin").ok, true);
});

test("share 用 member 即可通过", () => {
  const req = { actor, action: "share" as const, targetOrgId: "org-a" };
  assert.equal(assertActionAuthorized(req, "member").ok, true);
});

test("跨组织 manage 仅 platform-admin 可通过", () => {
  const req = { actor, action: "manage" as const, targetOrgId: "org-b" };
  assert.equal(assertActionAuthorized(req, "org-admin").ok, false);
  assert.equal(assertActionAuthorized(req, "platform-admin").ok, true);
});

test("export 跨组织对 member 拒绝", () => {
  const req = { actor, action: "export" as const, targetOrgId: "org-b" };
  const r = assertActionAuthorized(req, "member");
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /跨组织操作被拒绝/);
});

test("非法角色（不在枚举内）被显式拒绝，不 fail-open（阻断回归）", () => {
  const req = { actor, action: "manage" as const, targetOrgId: "org-a" };
  const r = assertActionAuthorized(req, "hacker" as unknown as "member");
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /非法角色/);
});

test("空 userId 的访问者被拒绝（阻断回归）", () => {
  const r = assertCrossOrgIsolation({
    actor: { userId: "", orgId: "org-a" },
    resourceOrgId: "org-a",
    resourceId: "r1",
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /标识不完整/);
});

test("部分掩码（含明文前缀）敏感字段仍判定为违规（阻断回归）", () => {
  const r = redactSensitiveFields([{ key: "api_key", value: "sk-live-****" }]);
  assert.equal(r.violations.length, 1);
  assert.equal(r.redacted[0].value, "[REDACTED]");
});

/* ------------------------------------------------------------------ *
 * 阻断回归：R188 脱敏缺陷（private_key 漏识别 + 半掩码误判为全遮盖）
 * ------------------------------------------------------------------ */

test("private_key 假值必须被识别为敏感字段并脱敏（R188）", () => {
  const r = redactSensitiveFields([{ key: "private_key", value: "DUMMY_NOT_A_SECRET" }]);
  assert.equal(r.violations.length, 1);
  assert.equal(r.redacted[0].value, "[REDACTED]");
});

test("半掩码 token（前后缀仍含明文）必须判定为违规而非已遮盖（R188）", () => {
  const r = redactSensitiveFields([
    { key: "token", value: "DUMMY_PREFIX[REDACTED]DUMMY_SUFFIX" },
  ]);
  // 值包含 "[REDACTED]" 子串但整体不是完整占位符，仍泄漏明文，必须记违规并重脱敏。
  assert.equal(r.violations.length, 1);
  assert.equal(r.redacted[0].value, "[REDACTED]");
});

test("完整占位符 [REDACTED] 不再记违规（R188 正例）", () => {
  const r = redactSensitiveFields([{ key: "token", value: "[REDACTED]" }]);
  assert.equal(r.violations.length, 0);
  assert.equal(r.redacted[0].value, "[REDACTED]");
});

test("授权入口拒绝未知操作及空主体，不依赖调用者预先运行其他检查", () => {
  assert.equal(assertActionAuthorized({ actor, action: "delete" as never, targetOrgId: "org-a" }, "member").ok, false);
  for (const req of [
    { actor: { userId: "", orgId: "org-a" }, action: "share" as const, targetOrgId: "org-a" },
    { actor: { userId: "u1", orgId: "" }, action: "share" as const, targetOrgId: "" },
    { actor, action: "share" as const, targetOrgId: " " },
  ]) assert.equal(assertActionAuthorized(req, "member").ok, false);
});

test("cookie 与连接串敏感字段必须被识别并脱敏（R188）", () => {
  const r = redactSensitiveFields([
    { key: "cookie", value: "sessionid=DUMMY_RAW_COOKIE" },
    { key: "connection_string", value: "postgres://user:DUMMY_PWD@host/db" },
  ]);
  assert.equal(r.violations.length, 2);
  assert.equal(r.redacted[0].value, "[REDACTED]");
  assert.equal(r.redacted[1].value, "[REDACTED]");
});
