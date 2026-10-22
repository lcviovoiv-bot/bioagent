import { test } from "node:test";
import assert from "node:assert/strict";

import {
  deriveHostPath,
  deriveContainerAlias,
  assertBindingComplete,
  assertPathSeparated,
  assertAssemblyValid,
  assertGpuVerified,
  assertManifestHashVerified,
  resolveReadonlyMount,
  type ReadonlyBinding,
  type AssemblyState,
} from "@/lib/references/readonly-mount";

/* ------------------------------------------------------------------ *
 * 构造器
 * ------------------------------------------------------------------ */

function binding(overrides: Partial<ReadonlyBinding> = {}): ReadonlyBinding {
  return { resourceId: "star", version: "GRCh38_v2.7.11b", contentHash: "a".repeat(64), ...overrides };
}

function goodAssembly(): AssemblyState {
  return { indexOk: true, assemblyOk: true, hashOk: true, missingLibs: [] };
}

/* ------------------------------------------------------------------ *
 * 路径派生
 * ------------------------------------------------------------------ */

test("宿主路径由 registry root 派生，客户端无法注入", () => {
  assert.equal(
    deriveHostPath("/data/refs", "star", "GRCh38_v2.7.11b"),
    "/data/refs/star/GRCh38_v2.7.11b",
  );
});

test("容器 alias 是独立只读挂载点，与宿主路径必然不同", () => {
  const host = deriveHostPath("/data/refs", "star", "v1");
  const alias = deriveContainerAlias("star", "v1");
  assert.equal(alias, "/mnt/biomni-refs/star/v1");
  assert.notEqual(host, alias);
});

test("非法 resourceId（路径穿越）→ 抛错", () => {
  assert.throws(() => deriveHostPath("/data/refs", "../etc", "v1"));
  assert.throws(() => deriveHostPath("/data/refs", "a/b", "v1"));
  assert.throws(() => deriveContainerAlias("a\\b", "v1"));
});

/* ------------------------------------------------------------------ *
 * 门禁一：绑定完整
 * ------------------------------------------------------------------ */

test("绑定完整（有 hash）→ 通过", () => {
  assert.equal(assertBindingComplete(binding()).ok, true);
});

test("缺 contentHash → 拒绝", () => {
  const r = assertBindingComplete(binding({ contentHash: null }));
  assert.equal(r.ok, false);
});

test("contentHash 非 64 位十六进制 SHA-256 → 拒绝（truthy 不是校验）", () => {
  assert.equal(assertBindingComplete(binding({ contentHash: "not-a-real-sha256" })).ok, false);
  assert.equal(assertBindingComplete(binding({ contentHash: "" })).ok, false);
  assert.equal(assertBindingComplete(binding({ contentHash: "A".repeat(64) })).ok, false); // 大写 hex 非法
});

test("声明 hash 必须与 registry 实际 manifest hash 对齐", () => {
  const good = "a".repeat(64);
  // 两者一致 → 通过
  assert.equal(assertManifestHashVerified(binding(), good).ok, true);
  // 声明 hash 与 registry 重算 hash 不一致 → 拒绝
  const different = "b".repeat(64);
  assert.equal(assertManifestHashVerified(binding({ contentHash: good }), different).ok, false);
  // registry 未重算（null）→ 拒绝，不能声明已校验
  assert.equal(assertManifestHashVerified(binding(), null).ok, false);
});

test("空 resourceId / version → 拒绝", () => {
  assert.equal(assertBindingComplete(binding({ resourceId: "  " })).ok, false);
  assert.equal(assertBindingComplete(binding({ version: "" })).ok, false);
});

/* ------------------------------------------------------------------ *
 * 门禁二：路径分离
 * ------------------------------------------------------------------ */

test("宿主路径与容器 alias 分离 → 通过", () => {
  assert.equal(
    assertPathSeparated({ hostPath: "/data/refs/star/v1", containerAlias: "/mnt/biomni-refs/star/v1" }).ok,
    true,
  );
});

test("hostPath === containerAlias → 拒绝（未分离）", () => {
  const r = assertPathSeparated({ hostPath: "/mnt/fsx/dbs/star/v1", containerAlias: "/mnt/fsx/dbs/star/v1" });
  assert.equal(r.ok, false);
});

test("容器 alias 非绝对路径 → 拒绝", () => {
  const r = assertPathSeparated({ hostPath: "/data/refs/star/v1", containerAlias: "star/v1" });
  assert.equal(r.ok, false);
});

/* ------------------------------------------------------------------ *
 * 门禁三：装配有效
 * ------------------------------------------------------------------ */

test("装配完整 → 通过", () => {
  assert.equal(assertAssemblyValid(goodAssembly()).ok, true);
});

test("缺 index / hash 不一致 / 缺库 → 拒绝", () => {
  assert.equal(assertAssemblyValid({ ...goodAssembly(), indexOk: false }).ok, false);
  assert.equal(assertAssemblyValid({ ...goodAssembly(), hashOk: false }).ok, false);
  assert.equal(assertAssemblyValid({ ...goodAssembly(), missingLibs: ["db-light"] }).ok, false);
});

/* ------------------------------------------------------------------ *
 * 门禁四：GPU 权重
 * ------------------------------------------------------------------ */

test("非 GPU 权重 → 通过", () => {
  assert.equal(assertGpuVerified({ isGpuWeights: false, gpuValidated: false, resourceId: "star" }).ok, true);
});

test("GPU 权重未验证 → 拒绝", () => {
  const r = assertGpuVerified({ isGpuWeights: true, gpuValidated: false, resourceId: "esmc" });
  assert.equal(r.ok, false);
});

test("GPU 权重已验证 → 通过", () => {
  assert.equal(assertGpuVerified({ isGpuWeights: true, gpuValidated: true, resourceId: "esmc" }).ok, true);
});

/* ------------------------------------------------------------------ *
 * 综合：绑定 → 只读挂载 spec
 * ------------------------------------------------------------------ */

test("全绿绑定 → 产出只读挂载 spec", () => {
  const r = resolveReadonlyMount({
    binding: binding(),
    registryRoot: "/data/refs",
    assembly: goodAssembly(),
    isGpuWeights: false,
    gpuValidated: false,
    verifiedManifestSha256: "a".repeat(64),
  });
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.spec.readOnly, true);
    assert.equal(r.spec.hostPath, "/data/refs/star/GRCh38_v2.7.11b");
    assert.equal(r.spec.containerAlias, "/mnt/biomni-refs/star/GRCh38_v2.7.11b");
    assert.notEqual(r.spec.hostPath, r.spec.containerAlias);
  }
});

test("缺真实 verifiedManifestSha256 → 综合拒绝（CTRL-208）", () => {
  const r = resolveReadonlyMount({
    binding: binding(),
    registryRoot: "/data/refs",
    assembly: goodAssembly(),
    isGpuWeights: false,
    gpuValidated: false,
    verifiedManifestSha256: null,
  });
  assert.equal(r.ok, false);
});

test("声明 contentHash 与 registry 实际 manifest hash 不一致 → 综合拒绝", () => {
  const r = resolveReadonlyMount({
    binding: binding(),
    registryRoot: "/data/refs",
    assembly: goodAssembly(),
    isGpuWeights: false,
    gpuValidated: false,
    verifiedManifestSha256: "b".repeat(64),
  });
  assert.equal(r.ok, false);
});

test("缺 hash → 综合拒绝", () => {
  const r = resolveReadonlyMount({
    binding: binding({ contentHash: null }),
    registryRoot: "/data/refs",
    assembly: goodAssembly(),
    isGpuWeights: false,
    gpuValidated: false,
    verifiedManifestSha256: "a".repeat(64),
  });
  assert.equal(r.ok, false);
});

test("非法 resourceId（注入宿主路径）→ 综合拒绝", () => {
  const r = resolveReadonlyMount({
    binding: binding({ resourceId: "../etc" }),
    registryRoot: "/data/refs",
    assembly: goodAssembly(),
    isGpuWeights: false,
    gpuValidated: false,
    verifiedManifestSha256: "a".repeat(64),
  });
  assert.equal(r.ok, false);
});

test("装配缺库 → 综合拒绝", () => {
  const r = resolveReadonlyMount({
    binding: binding(),
    registryRoot: "/data/refs",
    assembly: { ...goodAssembly(), missingLibs: ["uniref100"] },
    isGpuWeights: false,
    gpuValidated: false,
    verifiedManifestSha256: "a".repeat(64),
  });
  assert.equal(r.ok, false);
});

test("GPU 权重未验证 → 综合拒绝", () => {
  const r = resolveReadonlyMount({
    binding: binding({ resourceId: "esmc" }),
    registryRoot: "/data/refs",
    assembly: goodAssembly(),
    isGpuWeights: true,
    gpuValidated: false,
    verifiedManifestSha256: "a".repeat(64),
  });
  assert.equal(r.ok, false);
});
