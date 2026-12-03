/**
 * A08 — 组织设置（`GET/PATCH /api/organizations/{id}`）纯逻辑
 *
 * 重点守两件事：
 *  1. egress 白名单是**安全面**：只接受精确 host 或 `*.example.com`，
 *     协议/端口/路径/中间通配一律 400，绝不"尽量接受"；
 *  2. 合并写不能顺手清掉内部键（`member_departments`）——那会让改一次设置
 *     把所有成员部门清零。
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  OrgSettingsError,
  isValidEgressDomain,
  mergeOrgSettings,
  parseOrgSettingsPatch,
  publicSettings,
} from "../../src/app/api/organizations/_lib/org-settings";

function isSettings(code: string, status: number) {
  return (error: unknown) => error instanceof OrgSettingsError && error.code === code && error.status === status;
}

test("egress 域名：精确 host 与 *. 通配合法，其余全部拒绝", () => {
  for (const ok of ["example.com", "api.example.co.uk", "*.example.com", "a1.b2.example.com"]) {
    assert.equal(isValidEgressDomain(ok), true, ok);
  }
  for (const bad of [
    "", "localhost", "http://example.com", "example.com:443", "example.com/path",
    "a.*.example.com", "*", "*.", "user@example.com", "exa mple.com", "-bad.com",
    `${"a".repeat(64)}.com`,
  ]) {
    assert.equal(isValidEgressDomain(bad), false, bad);
  }
});

test("PATCH 解析：只认 {settings:{…}}，未知键与错类型 400", () => {
  const parsed = parseOrgSettingsPatch({
    settings: {
      allowed_egress_domains: ["  Example.COM ", "example.com", "*.kegg.jp"],
      allow_all_egress: false,
    },
  });
  assert.deepEqual(parsed.allowed_egress_domains, ["example.com", "*.kegg.jp"], "去重 + 小写归一");
  assert.equal(parsed.allow_all_egress, false);

  assert.throws(() => parseOrgSettingsPatch({ settings: {} }), isSettings("empty_settings", 400));
  assert.throws(() => parseOrgSettingsPatch({ settings: { nope: 1 } }), isSettings("unknown_setting", 400));
  assert.throws(() => parseOrgSettingsPatch({ settings: { allow_all_egress: "yes" } }), isSettings("invalid_settings", 400));
  assert.throws(() => parseOrgSettingsPatch({ settings: { allowed_egress_domains: "example.com" } }), isSettings("invalid_egress_allowlist", 400));
  assert.throws(() => parseOrgSettingsPatch({ settings: { allowed_egress_domains: ["http://x.com"] } }), isSettings("invalid_egress_allowlist", 400));
  assert.throws(() => parseOrgSettingsPatch({ settings: {}, extra: 1 }), isSettings("unexpected_fields", 400));
  assert.throws(() => parseOrgSettingsPatch(null), isSettings("invalid_settings", 400));
  assert.throws(() => parseOrgSettingsPatch({ settings: [] }), isSettings("invalid_settings", 400));
});

test("合并写保留内部键与未出现的设置键", () => {
  const raw = JSON.stringify({
    member_departments: { u1: "湿实验" },
    allowed_egress_domains: ["a.com"],
    allow_all_egress: true,
    archived_at: "2026-01-01T00:00:00.000Z",
  });
  const merged = JSON.parse(mergeOrgSettings(raw, { allow_all_egress: false })) as Record<string, unknown>;
  assert.equal(merged.allow_all_egress, false);
  assert.deepEqual(merged.allowed_egress_domains, ["a.com"], "未出现的设置键必须保留");
  assert.deepEqual(merged.member_departments, { u1: "湿实验" }, "内部键不得被设置写清掉");
  assert.equal(merged.archived_at, "2026-01-01T00:00:00.000Z");

  // 损坏的 JSON 不能让写路径炸掉，也不能把旧内容"带过来"
  assert.deepEqual(JSON.parse(mergeOrgSettings("{oops", { allow_all_egress: true })), { allow_all_egress: true });
});

test("对外只暴露设置族，内部键不外泄", () => {
  const raw = JSON.stringify({
    member_departments: { u1: "湿实验" },
    archived_at: "x",
    allowed_egress_domains: ["a.com", 42],
    allow_all_egress: true,
  });
  assert.deepEqual(publicSettings(raw), { allowed_egress_domains: ["a.com"], allow_all_egress: true });
  assert.deepEqual(publicSettings("not json"), {});
});
