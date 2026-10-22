/**
 * T37 — 参考库只读挂载与资源 preflight（合同层）
 *
 * 冻结「resource_id/version/hash 绑定 run / 宿主路径与容器 alias 分离 / 错 assembly·index·hash·缺库阻断 /
 * GPU 权重真实运行后上线」四项不变量。
 * 本层是纯判定合同，独立于挂载运行时，把参考库挂载的绑定与 preflight 规则提取成可测试的纯函数。
 *
 * 与既有代码分工：
 *  - `src/lib/references/registry.ts` 的 preflightReferenceBindings 是运行时 preflight
 *  - `pipelines/tianhe/reference.py` 是天河侧参考库装配
 *  - 本层冻结「挂载绑定 + 完整性校验 + 上线门禁」的判定合同。
 */

/** 参考库资源绑定：resource_id + version + hash 唯一确定一份参考库。 */
export interface ReferenceBinding {
  resourceId: string;
  version: string;
  /** 参考库内容哈希（缺失则视为未校验，禁止绑定）。 */
  hash: string | null;
}

/** 宿主路径与容器 alias 的映射（必须分离，不得混用）。 */
export interface MountSpec {
  /** 宿主机上的真实路径。 */
  hostPath: string;
  /** 容器内挂载的 alias（只读）。 */
  containerAlias: string;
}

/** 参考库装配完整性检查项。 */
export interface AssemblyCheck {
  /** 装配的 reference index 是否齐全。 */
  indexOk: boolean;
  /** 装配的 assembly 是否匹配。 */
  assemblyOk: boolean;
  /** 装配内容哈希是否与声明一致。 */
  hashOk: boolean;
  /** 依赖库是否缺失。 */
  missingLibs: string[];
}

/** GPU 权重上线状态。 */
export type GpuWeightsStatus = "unverified" | "verified";

/** 一次挂载 preflight 请求。 */
export interface MountPreflight {
  binding: ReferenceBinding;
  mount: MountSpec;
  assembly: AssemblyCheck;
  /** 是否 GPU 权重类资源。 */
  gpuWeights: boolean;
  /** GPU 权重真实运行验证状态（gpuWeights=true 时生效）。 */
  gpuWeightsStatus: GpuWeightsStatus;
  /** registry.ts 读盘重算出的真实 manifest hash（不可由调用方编造/转发声明）。 */
  verifiedManifestHash: string | null;
}

/**
 * 门禁一：resource_id/version/hash 绑定 run。hash 为 null 视为「未校验」，禁止绑定。
 */
export function assertBindingComplete(binding: ReferenceBinding): { ok: true } | { ok: false; reason: string } {
  if (!binding.resourceId.trim() || !binding.version.trim()) {
    return { ok: false, reason: "参考库绑定不完整：resource_id 与 version 不能为空" };
  }
  if (!binding.hash) {
    return { ok: false, reason: `参考库 ${binding.resourceId}@${binding.version} 缺少内容 hash，未校验禁止绑定` };
  }
  return { ok: true };
}

/**
 * 组合门禁（与 registry.ts 实际校验结合）：声明层的 hash 只能算「声明」，不能算
 * 「已校验」。只有当它与 registry.ts 从磁盘真实 bytes 重算出的 manifest 摘要一致时
 * 才可判定内容可用。`verifiedManifestHash` 只能来自 registry.ts 的读盘 + 逐文件 hash，
 * 不能是调用方转发/编造的声明；二者不一致即拒绝。这是「truthy hash 不算校验」的执行点。
 */
export function assertReferenceHashVerified(
  binding: ReferenceBinding,
  verifiedManifestHash: string | null,
): { ok: true } | { ok: false; reason: string } {
  if (!binding.hash || !binding.hash.trim()) {
    return { ok: false, reason: `参考库 ${binding.resourceId}@${binding.version} 未提供声明 hash，无法对齐真实 manifest hash` };
  }
  if (!verifiedManifestHash || !verifiedManifestHash.trim()) {
    return { ok: false, reason: `参考库 ${binding.resourceId}@${binding.version} 缺少 registry.ts 实际重算的 manifest hash，禁止声明已校验` };
  }
  if (binding.hash !== verifiedManifestHash) {
    return { ok: false, reason: `参考库 ${binding.resourceId}@${binding.version} 声明 hash 与 registry 实际 manifest hash 不一致，禁止绑定` };
  }
  return { ok: true };
}

/**
 * 门禁二：宿主路径与容器 alias 分离。两者必须不同，且都非空。
 * 若相同，说明把宿主路径直接暴露进容器，违反隔离约定。
 */
export function assertMountSeparated(mount: MountSpec): { ok: true } | { ok: false; reason: string } {
  if (!mount.hostPath.trim() || !mount.containerAlias.trim()) {
    return { ok: false, reason: "宿主路径与容器 alias 均不能为空" };
  }
  if (mount.hostPath === mount.containerAlias) {
    return { ok: false, reason: "宿主路径与容器 alias 相同，未做分离（直接暴露宿主路径）" };
  }
  return { ok: true };
}

/**
 * 门禁三：错 assembly/index/hash/缺库阻断。任一装配项不通过即阻断。
 */
export function assertAssemblyValid(assembly: AssemblyCheck): { ok: true } | { ok: false; reasons: string[] } {
  const reasons: string[] = [];
  if (!assembly.indexOk) reasons.push("reference index 不齐全");
  if (!assembly.assemblyOk) reasons.push("assembly 不匹配");
  if (!assembly.hashOk) reasons.push("装配内容 hash 与声明不一致");
  if (assembly.missingLibs.length > 0) reasons.push(`缺依赖库：${assembly.missingLibs.join(", ")}`);
  if (reasons.length === 0) return { ok: true };
  return { ok: false, reasons };
}

/**
 * 门禁四：GPU 权重真实运行后上线。GPU 权重类资源在未经验证前，禁止上线（仅可挂载为不可用/未验证态）。
 */
export function assertGpuWeightsVerified(p: MountPreflight): { ok: true } | { ok: false; reason: string } {
  if (!p.gpuWeights) return { ok: true };
  if (p.gpuWeightsStatus !== "verified") {
    return { ok: false, reason: `GPU 权重资源 ${p.binding.resourceId} 未经验证，禁止上线` };
  }
  return { ok: true };
}

/** 一次完整 preflight 的综合判定。 */
export function preflightMount(p: MountPreflight): {
  ok: boolean;
  violations: string[];
} {
  const violations: string[] = [];

  const b = assertBindingComplete(p.binding);
  if (b.ok === false) violations.push(b.reason);

  // CTRL-208：强制对齐声明 hash 与 registry 实际 manifest bytes 摘要。
  // 单独比较两个传入字符串的 helper 不算 proof —— 这里把 assertReferenceHashVerified
  // 作为 preflight 的必要门禁，缺真实 verifiedManifestHash 即 fail-closed。
  const hv = assertReferenceHashVerified(p.binding, p.verifiedManifestHash);
  if (hv.ok === false) violations.push(hv.reason);

  const m = assertMountSeparated(p.mount);
  if (m.ok === false) violations.push(m.reason);

  const a = assertAssemblyValid(p.assembly);
  if (a.ok === false) violations.push(...a.reasons);

  const g = assertGpuWeightsVerified(p);
  if (g.ok === false) violations.push(g.reason);

  return { ok: violations.length === 0, violations };
}
