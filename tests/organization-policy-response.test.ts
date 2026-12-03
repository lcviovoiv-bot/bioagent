/**
 * 额度策略错误 → HTTP 的映射门禁。
 *
 * 两件事必须被钉住：
 * 1. 语义分组（429 额度/并发、403 策略、400 入参、503 未就绪）不能随手改；
 * 2. `src/lib/organizations` 里**每一个** `OrganizationPolicyError("…")` 字面量
 *    都必须在映射表里。少登记一个，运行时就会静默落到 500——或者更糟，
 *    被路由的旧兜底吃成 409，用户看到「冲突」而其实是「额度用完了」。
 *
 * 第 2 条用源码扫描而不是手抄清单：手抄的清单永远不会跟着代码漂移而红。
 */
import { it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ORGANIZATION_POLICY_CODES,
  UNKNOWN_ORGANIZATION_POLICY_STATUS,
  organizationPolicyResponse,
  organizationPolicyStatus,
} from "../src/lib/organizations/policy-response";

const root = fileURLToPath(new URL("..", import.meta.url));

/** 递归收集 organizations 目录下所有 .ts（不含测试）。 */
function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (name.endsWith(".ts")) out.push(path);
  }
  return out;
}

/** 源码里真实抛出的错误码全集。 */
function thrownCodes(): Set<string> {
  const found = new Set<string>();
  for (const file of sources(join(root, "src/lib/organizations"))) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/new OrganizationPolicyError\("([a-z0-9_]+)"\)/g)) {
      found.add(match[1]);
    }
  }
  return found;
}

it("扫描确实读到了源码，不是空集假绿", () => {
  // 正则写错、目录挪走、或文件被改名，都会让下面的「全部登记」变成 0 个也通过。
  // 19 是 2026-11-27 实测的抛点数量；以后只增不减，减了说明有人删了抛点而不是改映射。
  const codes = thrownCodes();
  assert.ok(codes.size >= 19, `期望至少 19 个抛点，实际 ${codes.size}: ${[...codes].sort().join(",")}`);
  assert.ok(codes.has("organization_daily_limit"), "必须仍能扫到额度闸的码");
  assert.ok(codes.has("organization_concurrency_limit"), "必须仍能扫到并发闸的码");
});

it("源码里每个错误码都已登记映射", () => {
  const registered = new Set(ORGANIZATION_POLICY_CODES);
  const missing = [...thrownCodes()].filter((code) => !registered.has(code)).sort();
  assert.deepEqual(missing, [], `这些码会静默落到 ${UNKNOWN_ORGANIZATION_POLICY_STATUS}，请补进 policy-response.ts`);
});

it("额度与并发用尽是 429，不是 402 也不是 409", () => {
  // 402 是「余额不足，得充钱」；额度用尽是「明天恢复」。
  // 409 是「状态冲突」；把它塞进 409 是这次要修的老 bug 本身。
  assert.equal(organizationPolicyStatus("organization_daily_limit"), 429);
  assert.equal(organizationPolicyStatus("organization_concurrency_limit"), 429);
});

it("需要人工动作的拒绝是 403", () => {
  for (const code of [
    "organization_access_denied",
    "invalid_membership_role",
    "organization_entitlement_missing",
    "machine_limit_exceeded",
  ]) {
    assert.equal(organizationPolicyStatus(code), 403, code);
  }
});

it("入参非法是 400，部署未就绪是 503", () => {
  for (const code of ["invalid_resource_budget", "invalid_actual_usage", "invalid_clock"]) {
    assert.equal(organizationPolicyStatus(code), 400, code);
  }
  assert.equal(organizationPolicyStatus("reservation_schema_not_ready"), 503);
});

it("未知码 fail closed 到 500，不假装成业务冲突", () => {
  assert.equal(organizationPolicyStatus("some_future_code"), UNKNOWN_ORGANIZATION_POLICY_STATUS);
  const response = organizationPolicyResponse("some_future_code");
  assert.equal(response.status, 500);
});

it("响应体同时给出 error 与 code，且 error 保持等于 code", () => {
  // error 等于 code 是兼容：runtime approve 的旧兜底读的就是 error 字段。
  const response = organizationPolicyResponse("organization_daily_limit");
  assert.equal(response.status, 429);
  return response.json().then((body) => {
    assert.equal(body.error, "organization_daily_limit");
    assert.equal(body.code, "organization_daily_limit");
  });
});

it("额度响应不可缓存", () => {
  // 缓存住的 429 会在额度恢复后继续挡人，比不返回还糟。
  assert.equal(organizationPolicyResponse("organization_daily_limit").headers.get("cache-control"), "private, no-store");
});
