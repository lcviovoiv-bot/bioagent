/**
 * T08 — 隔离 Python 持久会话（合同层）
 *
 * 上游 Biomni 的 Python 执行器跨 `<execute>` 块重用一个持久会话（保存 namespace），
 * 但该会话运行在无隔离的工作进程里：没有非 root 降权、没有只读挂载、没有
 * 项目私有读写目录、凭据可被会话内代码读到、网络不受控、无资源限额。
 * 一旦会话内代码越界（读别项目的文件、读平台凭据、写共享目录、fork 逃逸进程），
 * 上游没有任何服务端强制边界，只能靠「cwd + 环境变量」声称是沙箱 —— 这不是沙箱。
 *
 * 本模块是确定性、可测试的合同层，冻结「隔离 Python 持久会话」的四类不变量，
 * 全部是纯判定函数，不真正 fork 进程、不真正 chroot/mount：
 *
 *   1. 隔离边界（非 root / 只读源码与参考 / 项目私有读写 / 凭据不可达 /
 *      受控网络 / 资源限额）—— `assertIsolationBoundary`；
 *   2. namespace 跨块持久 + 检查点只存可序列化状态，重启显式恢复或重放 ——
 *      `checkpointSessionState` / `assertCheckpointRestorable`；
 *   3. 跨用户/跨项目读写拒绝 —— `assertCrossProjectAccessDenied`；
 *   4. 逃逸后代进程清理（进程树整体 tear down，而非只杀直接子进程）——
 *      `assertEscapeProcessCleanup`。
 *
 * 真实隔离执行属 `services/biomni-worker` 的运行时边界；本层保证的是「边界被
 * 服务端强制、且每一类越界都有可判定的拒绝语义」，下游（T09 执行观测 / T18
 * 端到端闭合）可直接复用而不必重新推导上游语义。
 */

/* ------------------------------------------------------------------ *
 * 1. 隔离边界
 * ------------------------------------------------------------------ */

/** 会话隔离边界：一条「必须服务端强制」的边界声明。 */
export interface IsolationBoundary {
  /** 是否以非 root 身份运行（true = 已降权）。 */
  nonRoot: boolean;
  /** 源码目录是否只读挂载（会话内代码不可写平台源码）。 */
  sourceReadOnly: boolean;
  /** 参考库目录是否只读挂载。 */
  referenceReadOnly: boolean;
  /** 是否存在项目私有的读写目录（会话只写自己的项目目录）。 */
  projectScratchIsolated: boolean;
  /** 平台凭据（token/密钥）是否对会话不可达。 */
  credentialsUnreachable: boolean;
  /** 网络是否受控（默认 deny，按需 allowlist）。 */
  networkRestricted: boolean;
  /** 是否施加了资源限额（CPU/内存/磁盘/超时）。 */
  resourceLimited: boolean;
}

/** 资源限额。 */
export interface ResourceLimits {
  /** 内存上限（字节），超限即终止。 */
  maxMemoryBytes: number;
  /** 磁盘写入上限（字节），超限即终止。 */
  maxDiskBytes: number;
  /** 单块执行超时（秒）。 */
  maxRuntimeSeconds: number;
}

/** 隔离边界审计结果。 */
export type BoundaryCheck =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * 判定一条隔离边界是否满足「服务端强制沙箱」的六项硬要求。
 * 任何一项缺失都视为「不是沙箱」而拒绝 —— 尤其不能只靠 cwd/环境变量声称沙箱。
 */
export function assertIsolationBoundary(b: IsolationBoundary): BoundaryCheck {
  const missing: string[] = [];
  if (!b.nonRoot) missing.push("未以非 root 身份运行");
  if (!b.sourceReadOnly) missing.push("源码目录未只读挂载");
  if (!b.referenceReadOnly) missing.push("参考库目录未只读挂载");
  if (!b.projectScratchIsolated) missing.push("无项目私有读写目录");
  if (!b.credentialsUnreachable) missing.push("平台凭据对会话可达");
  if (!b.networkRestricted) missing.push("网络不受控");
  if (!b.resourceLimited) missing.push("未施加资源限额");
  if (missing.length > 0) {
    return { ok: false, reason: `隔离边界缺失：${missing.join("、")}（仅靠 cwd/环境变量不能声称沙箱）` };
  }
  return { ok: true };
}

/**
 * 判定资源限额是否真实生效（非零、非 NaN、非负、安全整数）。
 * 限额为零或非法即视为「未限额」而拒绝。
 */
export function assertResourceLimitsValid(l: ResourceLimits): BoundaryCheck {
  const bad: string[] = [];
  if (!Number.isSafeInteger(l.maxMemoryBytes) || l.maxMemoryBytes <= 0) bad.push("内存限额非法");
  if (!Number.isSafeInteger(l.maxDiskBytes) || l.maxDiskBytes <= 0) bad.push("磁盘限额非法");
  if (!Number.isSafeInteger(l.maxRuntimeSeconds) || l.maxRuntimeSeconds <= 0) bad.push("超时限额非法");
  if (bad.length > 0) {
    return { ok: false, reason: `资源限额非法：${bad.join("、")}` };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 2. namespace 跨块持久 + 检查点
 * ------------------------------------------------------------------ */

/** 会话检查点：只保存可序列化状态，禁止保存不可序列化对象（函数/句柄/流/模块）。 */
export interface SessionCheckpoint {
  /** 会话标识。 */
  sessionId: string;
  /** 所属用户（服务端已认证主体）。 */
  ownerId?: string;
  /** 所属项目（owner 绑定；无项目时为 null）。 */
  projectId?: string | null;
  /** 会话契约版本，防止跨版本恢复不兼容状态。 */
  schemaVersion?: number;
  /** 跨块持久化的 namespace 变量名列表。 */
  persistedNames: string[];
  /** 序列化后的状态快照（JSON 可表示的值）。 */
  snapshot: Record<string, unknown>;
  /** 快照产生的序列号，用于拒绝旧快照覆盖新状态。 */
  seq: number;
}

/** 会话可信身份（scope）。单调递增的 seq 只能防止旧快照回滚，不能替代身份绑定。 */
export interface SessionScope {
  sessionId: string;
  ownerId: string;
  projectId: string | null;
  schemaVersion: number;
}

/** 把 JSON 安全值深度复制一遍，断开与外部 namespace 的所有引用。 */
function deepCloneJsonSafe(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

/** 不可序列化值的类别（用于判定「能否进入检查点」）。 */
export type UnserializableKind = "function" | "symbol" | "stream" | "handle" | "module" | "undefined";

/**
 * 判定一个值是否可序列化进入检查点。只有 JSON 可安全表示的值（null/boolean/
 * number 有限值/string/数组/纯对象）才能持久化；函数、Symbol、流、句柄、模块、
 * undefined 一律拒绝 —— 否则「重启后显式恢复」无从谈起。
 */
export function isCheckpointSerializable(value: unknown): boolean {
  if (value === null) return true;
  const t = typeof value;
  if (t === "boolean" || t === "string") return true;
  if (t === "number") return Number.isFinite(value as number);
  if (t === "undefined") return false;
  if (t === "function" || t === "symbol" || t === "bigint") return false;
  if (Array.isArray(value)) return value.every(isCheckpointSerializable);
  if (t === "object") {
    // 拒绝流/句柄/模块等宿主对象：它们通常携带不可序列化的内部状态。
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return false;
    return Object.values(value as Record<string, unknown>).every(isCheckpointSerializable);
  }
  return false;
}

/**
 * 构建一份检查点：只接受可序列化的 namespace 快照。
 * 任何不可序列化的值都拒绝（返回 ok:false），而不是静默丢弃或存一个「假快照」。
 * 快照做深度复制，检查点之外对 namespace 的修改不会改变已批准快照。
 * scope 必填：创建「可恢复」检查点必须绑定完整可信身份（owner/project/版本），
 * 且身份字段做运行时类型校验（ownerId 非空字符串、projectId 显式 null 或非空字符串、
 * schemaVersion 安全非负整数）。省略或缺字段/坏类型一律拒绝。
 */
export function checkpointSessionState(
  sessionId: string,
  namespace: Record<string, unknown>,
  seq: number,
  scope: Omit<SessionScope, "sessionId">,
): { ok: true; checkpoint: SessionCheckpoint } | { ok: false; reason: string } {
  // 运行时 fail-closed：创建「可恢复」检查点必须绑定完整目标 scope。
  // 省略 scope（JS 调用方）或 scope 不完整都拒绝，不得生成一个 restore 必然拒绝的 checkpoint。
  if (scope === undefined || scope === null) {
    return { ok: false, reason: "创建持久检查点必须提供完整 scope（owner/project/版本），禁止省略" };
  }
  if (typeof sessionId !== "string" || sessionId.trim() === "") {
    return { ok: false, reason: "会话 sessionId 非法（须为非空字符串）" };
  }
  const identity = identityFieldsComplete(scope);
  if (identity.ok === false) return identity;
  if (!Number.isSafeInteger(seq) || seq < 0) {
    return { ok: false, reason: `检查点序列号非法：${seq}` };
  }
  for (const [name, value] of Object.entries(namespace)) {
    if (!isCheckpointSerializable(value)) {
      return { ok: false, reason: `namespace 变量「${name}」不可序列化，禁止进入检查点` };
    }
  }
  return {
    ok: true,
    checkpoint: {
      sessionId,
      ownerId: scope.ownerId,
      projectId: scope.projectId,
      schemaVersion: scope.schemaVersion,
      persistedNames: Object.keys(namespace),
      snapshot: deepCloneJsonSafe(namespace) as Record<string, unknown>,
      seq,
    },
  };
}

/**
 * 检查点身份完整性：ownerId 非空、projectId 已声明（可为 null）、schemaVersion 合法。
 * 缺任一字段的「旧快照」都禁止恢复 —— 缺字段不得退化为「跳过校验」。
 * 这是 fail-closed 的硬门禁：恢复入口必须先过这里，公共便利入口也不可绕过。
 */
/**
 * 身份字段运行时校验：ownerId 非空字符串、projectId 显式 null 或非空字符串、
 * schemaVersion 安全非负整数。缺字段（undefined）或类型非法（数字/对象/数组/空串）
 * 一律拒绝 —— 不能只靠 TS 签名，运行时坏值也必须 fail-closed。
 */
function identityFieldsComplete(fields: {
  ownerId?: unknown;
  projectId?: unknown;
  schemaVersion?: unknown;
}): BoundaryCheck {
  if (typeof fields.ownerId !== "string" || fields.ownerId.trim() === "") {
    return { ok: false, reason: "缺少 owner 身份（ownerId 须为非空字符串）" };
  }
  if (fields.projectId === undefined) {
    return { ok: false, reason: "缺少 project 身份（projectId 未声明）" };
  }
  if (fields.projectId !== null && (typeof fields.projectId !== "string" || fields.projectId.trim() === "")) {
    return { ok: false, reason: "project 身份非法（须为显式 null 或非空字符串）" };
  }
  if (typeof fields.schemaVersion !== "number" || !Number.isSafeInteger(fields.schemaVersion) || fields.schemaVersion < 0) {
    return { ok: false, reason: "契约版本非法（schemaVersion 须为安全非负整数）" };
  }
  return { ok: true };
}

/** 目标 scope 运行时校验：sessionId 非空字符串 + 身份字段完整。 */
function scopeFieldsValid(scope: SessionScope): BoundaryCheck {
  if (typeof scope.sessionId !== "string" || scope.sessionId.trim() === "") {
    return { ok: false, reason: "目标会话 sessionId 非法（须为非空字符串）" };
  }
  return identityFieldsComplete(scope);
}

/** 检查点身份完整性（沿用 identityFieldsComplete 的统一门禁）。 */
function checkpointIdentityComplete(checkpoint: SessionCheckpoint): BoundaryCheck {
  return identityFieldsComplete(checkpoint);
}

/**
 * 判定「检查点能否显式恢复到给定目标会话」：必须绑定目标 scope（session/owner/project/版本），
 * 身份完整且逐字段一致，且每个持久化变量都在快照里。省略 scope 或缺身份字段一律拒绝（fail-closed），
 * 公共便利入口不可绕过 —— 结构性检查不得冒充「已授权恢复」。
 */
export function assertCheckpointRestorable(
  checkpoint: SessionCheckpoint,
  expectedNames: string[],
  scope: SessionScope,
): BoundaryCheck {
  // 运行时 fail-closed：目标 scope 不可省略（JS 调用方省略也要拒绝），
  // 否则「只做结构完整检查」会被误当成「已授权恢复到某会话」。
  if (scope === undefined || scope === null) {
    return { ok: false, reason: "恢复检查点必须绑定目标 scope（session/owner/project/版本），禁止省略" };
  }
  if (!Number.isSafeInteger(checkpoint.seq) || checkpoint.seq < 0) {
    return { ok: false, reason: `检查点序列号非法：${checkpoint.seq}` };
  }
  const match = assertCheckpointScopeMatches(checkpoint, scope);
  if (match.ok === false) return match;
  const missing = expectedNames.filter((n) => !(n in checkpoint.snapshot));
  if (missing.length > 0) {
    return { ok: false, reason: `重启恢复失败：变量 [${missing.join(", ")}] 不在快照中，无法显式恢复` };
  }
  return { ok: true };
}

/**
 * 判定「检查点能否恢复到给定会话身份」：session/owner/project/版本必须一致。
 * 单调 seq 不能替代身份绑定 —— 属于 A 的检查点绝不能恢复到 B。
 * 缺 ownerId/projectId/schemaVersion 的旧快照直接拒绝（缺字段不得退化为跳过校验）。
 */
export function assertCheckpointScopeMatches(
  checkpoint: SessionCheckpoint,
  scope: SessionScope,
): BoundaryCheck {
  const scopeIdentity = scopeFieldsValid(scope);
  if (scopeIdentity.ok === false) return scopeIdentity;
  const identity = checkpointIdentityComplete(checkpoint);
  if (identity.ok === false) return identity;
  if (checkpoint.sessionId !== scope.sessionId) {
    return { ok: false, reason: `检查点属于会话 ${checkpoint.sessionId}，不能恢复到会话 ${scope.sessionId}` };
  }
  if (checkpoint.ownerId !== scope.ownerId) {
    return { ok: false, reason: `检查点属于 owner ${checkpoint.ownerId}，不能恢复到 owner ${scope.ownerId}` };
  }
  if (checkpoint.projectId !== scope.projectId) {
    return { ok: false, reason: `检查点属于 project ${checkpoint.projectId}，不能恢复到 project ${scope.projectId}` };
  }
  if (checkpoint.schemaVersion !== scope.schemaVersion) {
    return { ok: false, reason: `检查点契约版本 ${checkpoint.schemaVersion} 与执行器版本 ${scope.schemaVersion} 不一致` };
  }
  return { ok: true };
}

/**
 * 判定「旧快照是否会被错误地覆盖新状态」：恢复时必须拒绝 seq 更小的旧快照，
 * 否则一个迟到的旧检查点会把会话回滚到更早状态。
 */
export function shouldRestoreCheckpoint(checkpoint: SessionCheckpoint, lastSeq: number): boolean {
  return checkpoint.seq > lastSeq;
}

/* ------------------------------------------------------------------ *
 * 3. 跨用户 / 跨项目访问拒绝
 * ------------------------------------------------------------------ */

/** 一次文件访问尝试。 */
export interface FileAccessAttempt {
  /** 请求访问的会话所属用户/项目。 */
  ownerId: string;
  /** 目标路径所属的用户/项目。 */
  targetOwnerId: string;
  /** 访问类型。 */
  mode: "read" | "write";
  /** 目标路径。 */
  path: string;
}

/**
 * 判定跨用户/跨项目访问是否应被拒绝：任何 owner 不匹配的访问都拒绝，
 * 尤其写操作。空 ownerId / 空 path 也无法建立合法主体或目标，一律拒绝（fail-closed）。
 */
export function assertCrossProjectAccessDenied(attempt: FileAccessAttempt): BoundaryCheck {
  if (!attempt.ownerId || !attempt.ownerId.trim()) {
    return { ok: false, reason: "访问主体 ownerId 为空，无法建立隔离身份" };
  }
  if (!attempt.path || !attempt.path.trim()) {
    return { ok: false, reason: "访问目标 path 为空" };
  }
  if (attempt.ownerId !== attempt.targetOwnerId) {
    return {
      ok: false,
      reason: `跨项目访问被拒绝：owner ${attempt.ownerId} 试图 ${attempt.mode} owner ${attempt.targetOwnerId} 的 ${attempt.path}`,
    };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 4. 逃逸后代进程清理
 * ------------------------------------------------------------------ */

/** 会话派生的进程。 */
export interface SessionProcess {
  pid: number;
  /** 父进程 pid（会话根进程父为自身或 0）。 */
  ppid: number;
  /** 是否仍在运行。 */
  alive: boolean;
}

/** 进程树清理结果。 */
export interface CleanupResult {
  ok: boolean;
  /** 本次清理终止的 pid 列表（含逃逸后代，不含早已退出的进程）。 */
  killed: number[];
  /** 清理后仍存活的进程（>0 说明逃逸清理不彻底）。 */
  survivors: number[];
  reason: string;
}

/**
 * 判定「会话终止后逃逸后代进程是否被彻底清理」。
 *
 * 核心不变量：会话根进程及其所有（无论嵌套多深、是否 detach/双 fork）后代进程
 * 都必须随会话终止一起被清理。只杀直接子进程而放过 detach 的孙进程 = 逃逸未清理，
 * 判定为失败。`pid`/`ppid` 必须是非负安全整数；非法 pid 直接拒绝（fail-closed）。
 */
export function assertEscapeProcessCleanup(
  sessionRootPid: number,
  processes: SessionProcess[],
): CleanupResult {
  if (!Number.isSafeInteger(sessionRootPid) || sessionRootPid < 0) {
    return { ok: false, killed: [], survivors: [], reason: `会话根进程 pid 非法：${sessionRootPid}` };
  }
  for (const p of processes) {
    if (!Number.isSafeInteger(p.pid) || p.pid < 0 || !Number.isSafeInteger(p.ppid) || p.ppid < 0) {
      return { ok: false, killed: [], survivors: [], reason: `进程 pid/ppid 非法：${p.pid}/${p.ppid}` };
    }
  }

  // 构建 pid -> 直接子进程集合，从会话根出发 BFS 收集整棵后代进程树。
  const children = new Map<number, number[]>();
  for (const p of processes) {
    const list = children.get(p.ppid) ?? [];
    list.push(p.pid);
    children.set(p.ppid, list);
  }

  const descendants = new Set<number>();
  const queue = [sessionRootPid];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const child of children.get(cur) ?? []) {
      if (!descendants.has(child)) {
        descendants.add(child);
        queue.push(child);
      }
    }
  }

  // 清理后仍存活的后代 = 逃逸未清理。
  const survivors = Array.from(descendants).filter((pid) => {
    const p = processes.find((x) => x.pid === pid);
    return p?.alive === true;
  });

  const killed = Array.from(descendants).filter((pid) => !survivors.includes(pid));

  if (survivors.length > 0) {
    return {
      ok: false,
      killed,
      survivors,
      reason: `逃逸后代进程未被清理：仍有 ${survivors.length} 个存活后代 [${survivors.join(", ")}]，进程树 tear down 不彻底`,
    };
  }
  return { ok: true, killed, survivors: [], reason: "会话根进程与全部后代已彻底清理" };
}
