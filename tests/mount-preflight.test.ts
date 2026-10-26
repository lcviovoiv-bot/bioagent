import { test } from "node:test";
import assert from "node:assert/strict";

import {
  assertAssemblyValid,
  assertBindingComplete,
  assertReferenceHashVerified,
  assertGpuWeightsVerified,
  assertMountSeparated,
  preflightMount,
  type MountPreflight,
} from "@/lib/references/mount-preflight";

function base(): MountPreflight {
  return {
    binding: { resourceId: "grch38", version: "v1", hash: "a".repeat(64) },
    mount: { hostPath: "/data/refs/grch38", containerAlias: "/refs/grch38" },
    assembly: { indexOk: true, assemblyOk: true, hashOk: true, missingLibs: [] },
    gpuWeights: false,
    gpuWeightsStatus: "unverified",
    verifiedManifestHash: "a".repeat(64),
  };
}

test("binding 完整（resource_id/version/hash 齐）通过", () => {
  assert.equal(assertBindingComplete(base().binding).ok, true);
});

test("binding 缺 hash 被拒绝", () => {
  const b = { resourceId: "grch38", version: "v1", hash: null };
  const r = assertBindingComplete(b);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /缺少内容 hash/);
});

test("binding 缺 version 被拒绝", () => {
  const b = { resourceId: "grch38", version: "", hash: "abc" };
  assert.equal(assertBindingComplete(b).ok, false);
});

test("宿主路径与容器 alias 分离：相同则拒绝", () => {
  const m = { hostPath: "/data/refs", containerAlias: "/data/refs" };
  const r = assertMountSeparated(m);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /未做分离/);
});

test("宿主路径与容器 alias 分离：不同则通过", () => {
  assert.equal(assertMountSeparated(base().mount).ok, true);
});

test("装配完整通过", () => {
  assert.equal(assertAssemblyValid(base().assembly).ok, true);
});

test("装配缺 index 或缺库被阻断", () => {
  const a = { indexOk: false, assemblyOk: true, hashOk: true, missingLibs: [] };
  const r = assertAssemblyValid(a);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reasons.join("\n"), /index 不齐全/);
});

test("装配 hash 不一致 + 缺库被阻断并列出全部原因", () => {
  const a = { indexOk: true, assemblyOk: true, hashOk: false, missingLibs: ["libhts.so"] };
  const r = assertAssemblyValid(a);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.reasons.length, 2);
});

test("非 GPU 权重资源跳过上线验证", () => {
  assert.equal(assertGpuWeightsVerified(base()).ok, true);
});

test("GPU 权重资源未验证禁止上线", () => {
  const p = { ...base(), gpuWeights: true, gpuWeightsStatus: "unverified" as const };
  const r = assertGpuWeightsVerified(p);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /未经验证/);
});

test("GPU 权重资源已验证可上线", () => {
  const p = { ...base(), gpuWeights: true, gpuWeightsStatus: "verified" as const };
  assert.equal(assertGpuWeightsVerified(p).ok, true);
});

test("完整 preflight 全合规通过", () => {
  assert.equal(preflightMount(base()).ok, true);
});

test("preflight 缺真实 verifiedManifestHash → 拒绝（CTRL-208，truthy hash 不算校验）", () => {
  const p = { ...base(), verifiedManifestHash: null };
  const r = preflightMount(p);
  assert.equal(r.ok, false);
  assert.ok(r.violations.some((v) => /manifest hash/.test(v)));
});

test("preflight 声明 hash 与 registry 实际 manifest hash 不一致 → 拒绝", () => {
  const p = { ...base(), verifiedManifestHash: "b".repeat(64) };
  const r = preflightMount(p);
  assert.equal(r.ok, false);
  assert.ok(r.violations.some((v) => /不一致/.test(v)));
});

test("preflight 多缺陷叠加全部列出", () => {
  const p: MountPreflight = {
    binding: { resourceId: "grch38", version: "v1", hash: null },
    mount: { hostPath: "/x", containerAlias: "/x" },
    assembly: { indexOk: false, assemblyOk: false, hashOk: false, missingLibs: ["libA"] },
    gpuWeights: true,
    gpuWeightsStatus: "unverified",
    verifiedManifestHash: null,
  };
  const r = preflightMount(p);
  assert.equal(r.ok, false);
  assert.ok(r.violations.length >= 5);
});

/* ------------------------------------------------------------------ *
 * 与 registry.ts 实际校验组合（assertReferenceHashVerified）
 * ------------------------------------------------------------------ */

test("声明 hash 必须与 registry 实际 manifest hash 一致", () => {
  const b = { resourceId: "grch38", version: "v1", hash: "a".repeat(64) };
  assert.equal(assertReferenceHashVerified(b, "a".repeat(64)).ok, true);
  assert.equal(assertReferenceHashVerified(b, "b".repeat(64)).ok, false);
  assert.equal(assertReferenceHashVerified(b, null).ok, false); // registry 未重算
  assert.equal(assertReferenceHashVerified({ resourceId: "grch38", version: "v1", hash: null }, "a".repeat(64)).ok, false);
});
