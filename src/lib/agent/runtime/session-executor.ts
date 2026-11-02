/**
 * W06 — 隔离会话执行器（离线状态机，三语言）
 *
 * base 的 `services/biomni-worker/adapter.ts` 里 `executeApprovedPlan` 只是一个
 * 「configured-boundary-check」占位 —— 它确认了边界存在，但没有真正实现隔离
 * Python 持久会话、R/Bash 文件交接、结构化捕获与超时进程树清理。T08/T09 的
 * next_actions 要求：
 *
 *   1. Python namespace 跨块持久，检查点只存可序列化状态，重启显式恢复；
 *   2. R/Bash 按文件交接跨语言状态，不谎称 R/Bash 继承 Python 内存；
 *   3. 结构化捕获 stdout/stderr/exit/elapsed，超时取消停止整个 run 边界；
 *   4. 逃逸后代进程树整体 tear down，而非只杀直接子进程。
 *
 * 本模块是确定性、可测试的离线状态机：它把上述不变量落成一个真正可运行的
 * 「会话生命周期」管理器（namespace 跨块持久 + 检查点 + 跨语言文件交接 +
 * 结构化捕获 + 进程树清理），不真正 fork 进程、不真正 chroot/mount —— 真实
 * 隔离由 `services/biomni-worker` 的隔离 Linux 环境承担。本层保证的是「会话
 * 执行器一旦接到真实隔离服务，就能以可判定、可测的方式正确管理会话」，下游
 * 不再需要重新推导上游语义。
 *
 * 关键 fail-closed 语义：
 *   - 检查点序列号必须单调递增，旧快照禁止回滚新状态；
 *   - 不可序列化的 namespace 值（函数/句柄/流/模块）禁止进入检查点；
 *   - 跨语言状态只能经文件交接，禁止直接声称内存继承；
 *   - 超时/取消后仍存活的后代进程 = 逃逸未清理，执行判定为失败。
 */

/* ------------------------------------------------------------------ *
 * 类型
 * ------------------------------------------------------------------ */

/** 一次执行块的语言。 */
export type ExecLanguage = "python" | "r" | "bash";

/** 一次执行块的结构化捕获。 */
export interface ExecCapture {
  stdout: string;
  stderr: string;
  /** 退出码（非 0 表示失败）。 */
  exitCode: number;
  /** 运行耗时（毫秒）。 */
  elapsedMs: number;
}

/** 会话内一个跨块持久变量。 */
export interface SessionVar {
  name: string;
  value: unknown;
}

/** 跨语言文件交接条目：一种语言写文件，另一种语言读文件。 */
export interface FileHandoff {
  /** 文件名（相对项目私有写目录）。 */
  name: string;
  /** 由哪种语言写入。 */
  writtenBy: ExecLanguage;
  /** 被哪种语言读取。 */
  readBy: ExecLanguage;
}

/**
 * 会话可信身份（scope）：把一次隔离执行绑定到 session/owner/project 与
 * 会话版本。单调递增的 seq 只能防止旧快照回滚新状态，不能替代身份绑定 ——
 * 一个属于 A（owner/project/session）的检查点绝不能恢复进 B 的执行器。
 */
export interface SessionScope {
  /** 会话唯一标识。 */
  sessionId: string;
  /** 所属用户（服务端已认证主体）。 */
  ownerId: string;
  /** 所属项目（owner 绑定；无项目时为 null）。 */
  projectId: string | null;
  /** 会话契约版本，防止跨版本恢复不兼容状态。 */
  schemaVersion: number;
}

/** 会话执行器状态。 */
export interface SessionState {
  sessionId: string;
  /** 会话可信身份（缺省为仅 sessionId 的退化形式，正式接入时由服务端填充）。 */
  scope: SessionScope;
  /** 当前 namespace（跨块持久变量）。 */
  namespace: Record<string, unknown>;
  /** 当前检查点序列号（单调递增）。 */
  seq: number;
  /** 已交接的文件。 */
  handoffs: FileHandoff[];
  /** 会话派生的进程。 */
  processes: SessionProcess[];
}

/** 会话派生的进程。 */
export interface SessionProcess {
  pid: number;
  ppid: number;
  alive: boolean;
}

/** 执行判定。 */
export type SessionCheck =
  | { ok: true; value?: unknown }
  | { ok: false; reason: string };

/** 检查点快照。恢复时身份必须与执行器一致。 */
export interface SessionCheckpoint {
  sessionId: string;
  /** 所属用户（与 sessionId 一起构成可信身份；缺失则拒绝跨会话恢复）。 */
  ownerId?: string;
  /** 所属项目（owner 绑定；无项目时为 null）。 */
  projectId?: string | null;
  /** 会话契约版本。 */
  schemaVersion?: number;
  seq: number;
  snapshot: Record<string, unknown>;
}

/* ------------------------------------------------------------------ *
 * 可序列化判定（等价于 T08 合同层的 isCheckpointSerializable）
 * ------------------------------------------------------------------ */

export function isSerializable(value: unknown): boolean {
  if (value === null) return true;
  const t = typeof value;
  if (t === "boolean" || t === "string") return true;
  if (t === "number") return Number.isFinite(value as number);
  if (t === "undefined" || t === "function" || t === "symbol" || t === "bigint") return false;
  if (Array.isArray(value)) return value.every(isSerializable);
  if (t === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return false;
    return Object.values(value as Record<string, unknown>).every(isSerializable);
  }
  return false;
}

/* ------------------------------------------------------------------ *
 * 会话执行器
 * ------------------------------------------------------------------ */

/** 会话契约当前版本（服务端接入时与运行时一起断言）。 */
export const SESSION_SCHEMA_VERSION = 1;

/**
 * 身份字段运行时校验：ownerId 非空字符串、projectId 显式 null 或非空字符串、
 * schemaVersion 安全非负整数。缺字段（undefined）或类型非法（数字/对象/数组/空串）
 * 一律 fail-closed —— 不能只靠 TS 签名，运行时坏值也必须拒绝。
 */
export function scopeFieldsValid(scope: Partial<Omit<SessionScope, "sessionId">>): { ok: true } | { ok: false; reason: string } {
  if (scope.ownerId === undefined || typeof scope.ownerId !== "string" || scope.ownerId.trim() === "") {
    return { ok: false, reason: "owner 身份非法（ownerId 须为非空字符串）" };
  }
  if (scope.projectId === undefined) {
    return { ok: false, reason: "project 身份未声明（projectId 须为显式 null 或非空字符串）" };
  }
  if (scope.projectId !== null && (typeof scope.projectId !== "string" || scope.projectId.trim() === "")) {
    return { ok: false, reason: "project 身份非法（projectId 须为显式 null 或非空字符串）" };
  }
  if (typeof scope.schemaVersion !== "number" || !Number.isSafeInteger(scope.schemaVersion) || scope.schemaVersion < 0) {
    return { ok: false, reason: "契约版本非法（schemaVersion 须为安全非负整数）" };
  }
  return { ok: true };
}

/** 把 JSON 安全值深度复制一遍，断开与原 namespace 的所有引用，防止
 * 检查点之外的修改改变已批准快照（反之亦然）。isSerializable 已保证传入
 * 值只有 null/boolean/number/string/数组/纯对象，JSON 往返安全且能剥除
 * 任何非 Object.prototype 原型。 */
function deepCloneJsonSafe(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

export class SessionExecutor {
  private state: SessionState;
  /** 构造时调用方传入的原始 scope（未做任何缺字段默认值填充），
   * 用于 scopeComplete() 的 fail-closed 校验：缺字段/坏类型必须被拒，
   * 不能靠 `?? null` / `?? 常量` 把缺字段冒充为完整可信身份。 */
  private readonly providedScope?: Partial<Omit<SessionScope, "sessionId">>;

  constructor(sessionId: string, scope?: Partial<Omit<SessionScope, "sessionId">>) {
    if (typeof sessionId !== "string" || sessionId.trim() === "") {
      throw new Error("sessionId 非法（须为非空字符串）");
    }
    this.providedScope = scope;
    // state.scope 仅作内部默认值持有（未提供 scope 时为退化形式）；
    // 是否「完整可信」由 scopeComplete() 基于 providedScope（原始入参）判定，
    // 不被下面的 ?? 默认值影响。
    this.state = {
      sessionId,
      scope: {
        sessionId,
        ownerId: scope?.ownerId ?? "",
        projectId: scope?.projectId === undefined ? null : scope.projectId,
        schemaVersion: scope?.schemaVersion === undefined ? SESSION_SCHEMA_VERSION : scope.schemaVersion,
      },
      namespace: {},
      seq: 0,
      handoffs: [],
      processes: [],
    };
  }

  /**
   * 是否具备「完整可信 scope」：调用方显式提供 scope，且原始入参中 ownerId 非空字符串、
   * projectId 显式 null 或非空字符串、schemaVersion 安全非负整数（不靠默认值填充）。
   * 只有完整 scope 才能生成/恢复「可恢复」的持久检查点。
   */
  private scopeComplete(): boolean {
    if (this.providedScope === undefined || this.providedScope === null) return false;
    return scopeFieldsValid(this.providedScope).ok;
  }

  /** 读当前 namespace（跨块持久状态）。 */
  get namespace(): Record<string, unknown> {
    return this.state.namespace;
  }

  /**
   * 跨块执行一个 Python 块：把块内产生的可序列化变量并入 namespace。
   * 只有可序列化的值才被持久；不可序列化值（函数/句柄/流/模块）拒绝持久。
   */
  executePythonBlock(vars: SessionVar[]): SessionCheck {
    const next: Record<string, unknown> = { ...this.state.namespace };
    for (const v of vars) {
      if (!v.name || !v.name.trim()) {
        return { ok: false, reason: "变量名不能为空" };
      }
      if (!isSerializable(v.value)) {
        return { ok: false, reason: `变量「${v.name}」不可序列化，禁止跨块持久` };
      }
      next[v.name] = v.value;
    }
    this.state.namespace = next;
    return { ok: true };
  }

  /**
   * 跨语言状态只经文件交接。R/Bash 不能直接继承 Python 内存 —— 必须通过
   * 一个明确的文件交接声明（写方语言 → 读方语言）。
   */
  handoffFile(handoff: FileHandoff): SessionCheck {
    if (!handoff.name || !handoff.name.trim()) {
      return { ok: false, reason: "交接文件名不能为空" };
    }
    if (handoff.writtenBy === handoff.readBy) {
      return { ok: false, reason: "同语言间无需文件交接（可直接共享内存）" };
    }
    this.state.handoffs.push(handoff);
    return { ok: true };
  }

  /**
   * 校验一次跨语言读取：读取方必须有一份对应语言的写方交接记录，
   * 否则就是「谎称 R/Bash 继承了 Python 内存」—— 拒绝。
   */
  assertHandoffPresent(name: string, reader: ExecLanguage): SessionCheck {
    const found = this.state.handoffs.some(
      (h) => h.name === name && h.readBy === reader,
    );
    if (!found) {
      return { ok: false, reason: `跨语言读取「${name}」缺少 ${reader} 的文件交接记录` };
    }
    return { ok: true };
  }

  /** 生成检查点：只允许可序列化 namespace，且快照做深度复制。
   * 只有调用方显式提供完整可信 scope（owner 非空、project 显式 null 或非空、版本合法）
   * 才允许生成「可恢复」检查点；未带 scope 或 scope 不完整的执行器在此显式拒绝，
   * 不得生成一个 restore 必然拒绝的 checkpoint。 */
  checkpoint(): { ok: true; checkpoint: SessionCheckpoint } | { ok: false; reason: string } {
    if (!this.scopeComplete()) {
      return {
        ok: false,
        reason: "执行器缺少完整可信 scope（owner/project/版本），禁止生成可恢复检查点",
      };
    }
    for (const [name, value] of Object.entries(this.state.namespace)) {
      if (!isSerializable(value)) {
        return { ok: false, reason: `namespace 变量「${name}」不可序列化，禁止进入检查点` };
      }
    }
    this.state.seq += 1;
    return {
      ok: true,
      checkpoint: {
        sessionId: this.state.sessionId,
        ownerId: this.state.scope.ownerId,
        projectId: this.state.scope.projectId,
        schemaVersion: this.state.scope.schemaVersion,
        seq: this.state.seq,
        snapshot: deepCloneJsonSafe(this.state.namespace) as Record<string, unknown>,
      },
    };
  }

  /** 重启恢复：只有 seq 更新的检查点才被接受，旧快照禁止回滚。
   * 并且身份必须匹配 —— 一个属于 A（session/owner/project/版本）的检查点
   * 绝不能恢复进 B 的执行器（单调 seq 不能替代身份绑定）。快照做深度复制。 */
  restore(checkpoint: SessionCheckpoint): SessionCheck {
    // 执行器自身 scope 也必须完整可信：坏 scope（如 projectId 被运行时传成数字）
    // 不得作为恢复目标，否则跨 scope 比对形同虚设。
    if (!this.scopeComplete()) {
      return { ok: false, reason: "执行器缺少完整可信 scope（owner/project/版本），禁止恢复检查点" };
    }
    if (!Number.isSafeInteger(checkpoint.seq) || checkpoint.seq < 0) {
      return { ok: false, reason: `检查点序列号非法：${checkpoint.seq}` };
    }
    // 身份绑定：sessionId 必须一致（基础），owner/project/版本必须完整声明并严格一致。
    // 缺任一字段（旧快照）直接拒绝 —— 缺字段不得退化为「跳过校验」。
    if (checkpoint.sessionId !== this.state.sessionId) {
      return { ok: false, reason: `检查点属于会话 ${checkpoint.sessionId}，不能恢复到会话 ${this.state.sessionId}` };
    }
    if (typeof checkpoint.ownerId !== "string" || checkpoint.ownerId.trim() === "") {
      return { ok: false, reason: "检查点缺少 owner 身份（ownerId 为空或缺失），禁止恢复" };
    }
    if (checkpoint.projectId === undefined) {
      return { ok: false, reason: "检查点缺少 project 身份（projectId 未声明），禁止恢复" };
    }
    if (checkpoint.projectId !== null && (typeof checkpoint.projectId !== "string" || checkpoint.projectId.trim() === "")) {
      return { ok: false, reason: "检查点 project 身份非法（须为显式 null 或非空字符串），禁止恢复" };
    }
    if (typeof checkpoint.schemaVersion !== "number" || !Number.isSafeInteger(checkpoint.schemaVersion) || checkpoint.schemaVersion < 0) {
      return { ok: false, reason: "检查点缺少契约版本（schemaVersion 非法或缺失），禁止恢复" };
    }
    if (checkpoint.ownerId !== this.state.scope.ownerId) {
      return { ok: false, reason: `检查点属于 owner ${checkpoint.ownerId}，不能恢复到 owner ${this.state.scope.ownerId}` };
    }
    if (checkpoint.projectId !== this.state.scope.projectId) {
      return { ok: false, reason: `检查点属于 project ${checkpoint.projectId}，不能恢复到 project ${this.state.scope.projectId}` };
    }
    if (checkpoint.schemaVersion !== this.state.scope.schemaVersion) {
      return { ok: false, reason: `检查点契约版本 ${checkpoint.schemaVersion} 与执行器版本 ${this.state.scope.schemaVersion} 不一致` };
    }
    if (checkpoint.seq <= this.state.seq) {
      return { ok: false, reason: `旧检查点（seq=${checkpoint.seq}）禁止回滚当前状态（seq=${this.state.seq}）` };
    }
    if (!isSerializable(checkpoint.snapshot)) {
      return { ok: false, reason: "检查点快照含不可序列化值，禁止恢复" };
    }
    this.state.namespace = deepCloneJsonSafe(checkpoint.snapshot) as Record<string, unknown>;
    this.state.seq = checkpoint.seq;
    return { ok: true };
  }

  /** 记录一次执行块的进程（父进程 + 后代）。 */
  recordProcesses(processes: SessionProcess[]): SessionCheck {
    for (const p of processes) {
      if (!Number.isSafeInteger(p.pid) || p.pid < 0 || !Number.isSafeInteger(p.ppid) || p.ppid < 0) {
        return { ok: false, reason: `进程 pid/ppid 非法：${p.pid}/${p.ppid}` };
      }
    }
    this.state.processes.push(...processes);
    return { ok: true };
  }

  /**
   * 会话终止后清理整棵进程树。从会话根进程 BFS 收集所有后代，任何仍存活的后代
   * 都判定为「逃逸未清理」，执行失败。返回终止的 pid 列表与幸存者列表。
   */
  cleanupProcessTree(sessionRootPid: number): { killed: number[]; survivors: number[]; ok: boolean } {
    if (!Number.isSafeInteger(sessionRootPid) || sessionRootPid < 0) {
      return { killed: [], survivors: [], ok: false };
    }
    const children = new Map<number, number[]>();
    for (const p of this.state.processes) {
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
    const byPid = new Map(this.state.processes.map((p) => [p.pid, p]));
    const survivors = Array.from(descendants).filter((pid) => byPid.get(pid)?.alive === true);
    const killed = Array.from(descendants).filter((pid) => !survivors.includes(pid));
    return { killed, survivors, ok: survivors.length === 0 };
  }

  /** 结构化捕获的校验：exitCode 必须非负安全整数，elapsedMs 非负。 */
  validateCapture(capture: ExecCapture): SessionCheck {
    if (!Number.isSafeInteger(capture.exitCode) || capture.exitCode < 0) {
      return { ok: false, reason: `退出码非法：${capture.exitCode}` };
    }
    if (!Number.isSafeInteger(capture.elapsedMs) || capture.elapsedMs < 0) {
      return { ok: false, reason: `运行耗时非法：${capture.elapsedMs}` };
    }
    return { ok: true };
  }
}

/** 便捷构造：从已有状态恢复一个执行器。 */
export function sessionExecutorFrom(sessionId: string, scope?: Partial<Omit<SessionScope, "sessionId">>): SessionExecutor {
  return new SessionExecutor(sessionId, scope);
}
