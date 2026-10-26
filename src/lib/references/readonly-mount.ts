/**
 * W14 — 参考库只读挂载的宿主/容器路径分离（运行时 adapter）
 *
 * base 的 `registry.ts` 已经做了 manifest 校验 + symlink 禁止 + owner scope +
 * GPU 校验的只读 preflight，但它把「宿主真实路径」与「容器内挂载 alias」揉在
 * 一个 `mountTarget` 字段里（`/mnt/fsx/dbs/...`），没有在类型层固化二者的分离。
 * 这带来两类风险：
 *
 *   1. 宿主路径被直接暴露进容器（hostPath === containerAlias），违反隔离；
 *   2. 客户端通过 binding 注入宿主路径（`/etc/passwd` 之类），绕过服务端只读根。
 *
 * 本模块是确定性、可测试的运行时 adapter，把「资源绑定 → 只读挂载 spec」的
 * 解析规则显式化：
 *
 *   - 宿主目录只能由服务端从 `BIOMNI_REFERENCE_REGISTRY_ROOT` 派生，
 *     绝不接受客户端提供的任何路径；
 *   - 容器 alias 是固定的只读挂载点（`/mnt/biomni-refs/<resourceId>/<version>`），
 *     与宿主路径严格分离；
 *   - 只有通过「绑定完整 + 路径分离 + 装配有效 + GPU 已验」四项门禁的绑定，
 *     才能产出可挂载 spec，任何一项不满足即拒绝（fail-closed）。
 *
 * 与 `registry.ts` 的分工：registry.ts 管「manifest 真值校验」（读盘、hash、symlink），
 * 本模块管「绑定 → 只读挂载 spec」的路径分离与门禁合成，二者可组合、不重叠。
 */

/* ------------------------------------------------------------------ *
 * 类型
 * ------------------------------------------------------------------ */

/** 参考库绑定：resource_id + version + 内容 hash 唯一确定一份资源。 */
export interface ReadonlyBinding {
  resourceId: string;
  version: string;
  /** 内容 hash（null = 未校验，禁止绑定）。必须是 64 位十六进制 SHA-256。 */
  contentHash: string | null;
}

/** 只读挂载 spec：宿主路径与容器 alias 严格分离。 */
export interface ReadonlyMountSpec {
  /** 服务端从 registry root 派生的宿主真实路径。 */
  hostPath: string;
  /** 容器内只读挂载点（与 hostPath 不同）。 */
  containerAlias: string;
  /** 是否只读（恒 true，本模块只产出只读挂载）。 */
  readOnly: true;
}

/** 装配完整性。 */
export interface AssemblyState {
  indexOk: boolean;
  assemblyOk: boolean;
  hashOk: boolean;
  missingLibs: string[];
}

/** 挂载门禁判定结果。 */
export type MountCheck =
  | { ok: true; spec: ReadonlyMountSpec }
  | { ok: false; reason: string };

/* ------------------------------------------------------------------ *
 * 路径派生（服务端唯一权威）
 * ------------------------------------------------------------------ */

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/;

/**
 * 从 registry root 派生宿主目录。只接受安全段（resourceId / version），
 * 任何 `/`、`..`、`\`、绝对路径都拒绝 —— 客户端不可能借此注入宿主路径。
 */
export function deriveHostPath(
  registryRoot: string,
  resourceId: string,
  version: string,
): string {
  if (!SAFE_SEGMENT.test(resourceId) || !SAFE_SEGMENT.test(version)) {
    throw new Error("resourceId/version 不是安全的 registry key");
  }
  return `${registryRoot.replace(/\/+$/, "")}/${resourceId}/${version}`;
}

/**
 * 派生容器内只读 alias。与宿主路径必然不同（前缀不同），保证分离。
 */
export function deriveContainerAlias(resourceId: string, version: string): string {
  if (!SAFE_SEGMENT.test(resourceId) || !SAFE_SEGMENT.test(version)) {
    throw new Error("resourceId/version 不是安全的 registry key");
  }
  return `/mnt/biomni-refs/${resourceId}/${version}`;
}

/* ------------------------------------------------------------------ *
 * 门禁一：绑定完整（hash 不得为 null，且必须是合法 SHA-256）
 * ------------------------------------------------------------------ */

const SHA256 = /^[a-f0-9]{64}$/;

/**
 * 声明层的 contentHash 必须是一个真实 64 位十六进制 SHA-256。一个 truthy 字符串
 * 不是校验结果 —— 只有由 registry.ts 从实际 bytes 重算出来的 digest 才能作为事实源。
 */
export function assertBindingComplete(b: ReadonlyBinding): { ok: true } | { ok: false; reason: string } {
  if (!b.resourceId.trim() || !b.version.trim()) {
    return { ok: false, reason: "绑定不完整：resourceId 与 version 不能为空" };
  }
  if (!b.contentHash) {
    return { ok: false, reason: `资源 ${b.resourceId}@${b.version} 缺内容 hash，未校验禁止绑定` };
  }
  if (!SHA256.test(b.contentHash)) {
    return { ok: false, reason: `资源 ${b.resourceId}@${b.version} 的 contentHash 不是合法 SHA-256` };
  }
  return { ok: true };
}

/**
 * 组合门禁（与 registry.ts 实际校验结合）：声明的 contentHash 必须与 registry.ts
 * 从磁盘真实 bytes 重算出的 manifestSha256 一致。`verifiedManifestSha256` 只能来自
 * `registry.ts` 的 `validateReferenceVersion`（读盘 + 逐文件 sha256），不能是调用方
 * 自行编造/转发的声明。二者不一致即拒绝 —— 这是「truthy hash 不算校验」的执行点。
 */
export function assertManifestHashVerified(
  binding: ReadonlyBinding,
  verifiedManifestSha256: string | null,
): { ok: true } | { ok: false; reason: string } {
  if (!binding.contentHash || !SHA256.test(binding.contentHash)) {
    return { ok: false, reason: `资源 ${binding.resourceId}@${binding.version} 未提供合法 contentHash，无法对齐真实 manifest hash` };
  }
  if (!verifiedManifestSha256 || !SHA256.test(verifiedManifestSha256)) {
    return { ok: false, reason: `资源 ${binding.resourceId}@${binding.version} 缺少 registry.ts 实际重算的 manifest hash，禁止声明已校验` };
  }
  if (binding.contentHash !== verifiedManifestSha256) {
    return { ok: false, reason: `资源 ${binding.resourceId}@${binding.version} 声明 hash 与 registry 实际 manifest hash 不一致，禁止绑定` };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 门禁二：宿主路径与容器 alias 分离
 * ------------------------------------------------------------------ */

export function assertPathSeparated(spec: { hostPath: string; containerAlias: string }): { ok: true } | { ok: false; reason: string } {
  if (!spec.hostPath.trim() || !spec.containerAlias.trim()) {
    return { ok: false, reason: "宿主路径与容器 alias 均不能为空" };
  }
  if (spec.hostPath === spec.containerAlias) {
    return { ok: false, reason: "宿主路径与容器 alias 相同，未做分离" };
  }
  if (!spec.containerAlias.startsWith("/")) {
    return { ok: false, reason: "容器 alias 必须是绝对只读挂载点" };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 门禁三：装配有效
 * ------------------------------------------------------------------ */

export function assertAssemblyValid(a: AssemblyState): { ok: true } | { ok: false; reason: string } {
  const missing: string[] = [];
  if (!a.indexOk) missing.push("index 不齐全");
  if (!a.assemblyOk) missing.push("assembly 不匹配");
  if (!a.hashOk) missing.push("内容 hash 不一致");
  if (a.missingLibs.length > 0) missing.push(`缺依赖库：${a.missingLibs.join(", ")}`);
  if (missing.length > 0) return { ok: false, reason: missing.join("；") };
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 门禁四：GPU 权重真实运行后上线
 * ------------------------------------------------------------------ */

export function assertGpuVerified(input: {
  isGpuWeights: boolean;
  gpuValidated: boolean;
  resourceId: string;
}): { ok: true } | { ok: false; reason: string } {
  if (!input.isGpuWeights) return { ok: true };
  if (!input.gpuValidated) {
    return { ok: false, reason: `GPU 权重资源 ${input.resourceId} 未经验证，禁止上线` };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 综合：绑定 → 只读挂载 spec
 * ------------------------------------------------------------------ */

/**
 * 把一条资源绑定解析成可挂载的只读 spec。宿主路径只由服务端 registry root 派生，
 * 客户端无法注入；四项门禁任一不满足即拒绝。
 *
 * 关键接线（CTRL-208）：本函数不再接受「truthy contentHash 即算已校验」。调用方
 * 必须先经 registry.ts 的 `validateReferenceVersion` 读盘重算得到真实 manifest hash，
 * 通过 `verifiedManifestSha256` 传入；本函数会强制用 `assertManifestHashVerified` 对齐
 * 声明的 contentHash 与实际 manifest bytes 摘要，不一致即拒绝。任何声称「已核验挂载」
 * 而缺真实 verifiedManifestSha256 的调用都 fail-closed。
 */
export function resolveReadonlyMount(input: {
  binding: ReadonlyBinding;
  registryRoot: string;
  assembly: AssemblyState;
  isGpuWeights: boolean;
  gpuValidated: boolean;
  /** registry.ts 读盘重算出的真实 manifest hash（不可由调用方编造/转发声明）。 */
  verifiedManifestSha256: string | null;
}): MountCheck {
  const b = assertBindingComplete(input.binding);
  if (b.ok === false) return b;

  // CTRL-208：强制对齐声明的 contentHash 与 registry 实际 manifest bytes 摘要。
  const verified = assertManifestHashVerified(input.binding, input.verifiedManifestSha256);
  if (verified.ok === false) return verified;

  let hostPath: string;
  let containerAlias: string;
  try {
    hostPath = deriveHostPath(input.registryRoot, input.binding.resourceId, input.binding.version);
    containerAlias = deriveContainerAlias(input.binding.resourceId, input.binding.version);
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "路径派生失败" };
  }

  const sep = assertPathSeparated({ hostPath, containerAlias });
  if (sep.ok === false) return sep;

  const asm = assertAssemblyValid(input.assembly);
  if (asm.ok === false) return asm;

  const gpu = assertGpuVerified({
    isGpuWeights: input.isGpuWeights,
    gpuValidated: input.gpuValidated,
    resourceId: input.binding.resourceId,
  });
  if (gpu.ok === false) return gpu;

  return { ok: true, spec: { hostPath, containerAlias, readOnly: true } };
}
