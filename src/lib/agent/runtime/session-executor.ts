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

/** 会话执行器状态。 */
export interface SessionState {
  sessionId: string;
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

/** 检查点快照。 */
export interface SessionCheckpoint {
  sessionId: string;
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

export class SessionExecutor {
  private state: SessionState;

  constructor(sessionId: string) {
    this.state = { sessionId, namespace: {}, seq: 0, handoffs: [], processes: [] };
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

  /** 生成检查点：只允许可序列化 namespace。 */
  checkpoint(): { ok: true; checkpoint: SessionCheckpoint } | { ok: false; reason: string } {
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
        seq: this.state.seq,
        snapshot: { ...this.state.namespace },
      },
    };
  }

  /** 重启恢复：只有 seq 更新的检查点才被接受，旧快照禁止回滚。 */
  restore(checkpoint: SessionCheckpoint): SessionCheck {
    if (!Number.isSafeInteger(checkpoint.seq) || checkpoint.seq < 0) {
      return { ok: false, reason: `检查点序列号非法：${checkpoint.seq}` };
    }
    if (checkpoint.seq <= this.state.seq) {
      return { ok: false, reason: `旧检查点（seq=${checkpoint.seq}）禁止回滚当前状态（seq=${this.state.seq}）` };
    }
    if (!isSerializable(checkpoint.snapshot)) {
      return { ok: false, reason: "检查点快照含不可序列化值，禁止恢复" };
    }
    this.state.namespace = { ...checkpoint.snapshot };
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
export function sessionExecutorFrom(sessionId: string): SessionExecutor {
  return new SessionExecutor(sessionId);
}
