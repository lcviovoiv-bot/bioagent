/**
 * 成员执行器：把 swarm 成员接到 **A1 真实工具执行**上。
 *
 * 对齐 INV-02 §2 M3 的机制结论：商业版里"成员 = 子 session"，成员跑的是真执行环境
 * （子会话有自己的工作目录、能跑代码、能产出文件），不是一次纯文本单轮 LLM。
 * 上一轮我方的成员执行器只调模型写一段散文，于是 `child-tree` 里每个节点都能点开、
 * 但点开没有任何产物可看——这不是协议差异，是能力缺失。
 *
 * 本模块的契约来自 `pump.ts` 的 `SwarmMemberRunner`：
 *   `({run, member, prompt, budgetFen, emit}) => {ok:true,text} | {ok:false,errorCode,error}`
 * 三个关键映射：
 *
 * 1. **`conversationId` = 成员子会话 id**（`member.conversationId`）。这是成员"是"
 *    一个会话这件事的唯一落点：A1 内核按 conversationId 划定 data_lake 子树，用错 id
 *    就会让两个成员在同一份数据上互相覆盖。
 * 2. **`history` 由成员 prompt 构造**：内核一次 turn 需要对话历史，而成员没有多轮
 *    对话（它就是一次委派），所以历史恒为一条 user 消息。把它写成 `history: [{role:
 *    "user", content: prompt}]` 而不是塞进 `query`：内核把 `query` 当作"本轮问题"，
 *    把 `history` 当作"上文"，成员的全部指令属于上文。
 * 3. **事件 → trace**：`execute` / `observation` / `thinking` / `solution` 折成
 *    `{kind, text}` 条目，经 `emit` 进 `member.traceJson`，再由 `member-session.ts`
 *    写进子会话的助手消息 payload —— 也就是 `task-channel` 与 `child-tree` 读的地方。
 *    失败也进 trace（`kind: "error"`），所以"某个成员挂了"能在树上看到原因。
 *
 * 产物路径：从回复文本与事件文本里抽**真实文件路径**（绝对路径 / `data_lake/...` /
 * 带分析常见扩展名的相对路径），作为 `kind: "artifact"` 的 trace 条目。抽的是字符串
 * 而不是去问执行环境"你到底写了什么"：内核没有 artifacts 清单接口，而模型在回答里
 * 一定会提到它保存的文件名（`KERNEL_DELIVERY_REQUIREMENT` 甚至强制它只写文件名）。
 *
 * 计费：A1 内核 turn **不带** token 账。`budgetFen` 在这里只作为"上游 pump 已按分配额
 * 扣费"的记账依据透传，本模块不做二次计费——把额度换算成内核的 token 上限需要内核侧
 * 支持，那是另一张卡（见汇报里的"未做到"）。这一点必须写清，否则会被当成"已经计费"。
 */
import {
  KernelA1Error,
  kernelA1Config,
  runKernelA1Turn,
  type KernelA1TransportConfig,
  type KernelA1TurnInput,
  type KernelA1TurnResult,
} from "../biomni/a1-kernel-transport";
import type { A1Event } from "../biomni/a1-loop";
import type { SwarmMemberRunner } from "./pump";

/** 一次 A1 turn 的调用函数。测试注入假 transport 时替换它，永不真发网络。 */
export type A1TurnFn = (input: KernelA1TurnInput) => Promise<KernelA1TurnResult>;

export interface TraceEntry {
  kind: string;
  text: string;
}

export interface A1MemberRunnerDeps {
  /** 注入的 turn 实现；缺省用真实 `runKernelA1Turn`。 */
  turn?: A1TurnFn;
  env?: NodeJS.ProcessEnv;
  /** 显式的内核配置（测试用）；缺省按 env 解析。 */
  config?: KernelA1TransportConfig;
  /** 单成员超时，毫秒；缺省沿用 transport 配置（15 分钟）。 */
  timeoutMs?: number;
}

/** A1 内核是否可用（URL + 足够长的 token）。可用性判断只有这一个出处。 */
export function a1KernelAvailable(env: NodeJS.ProcessEnv = process.env, config?: KernelA1TransportConfig): boolean {
  return Boolean(config ?? kernelA1Config(env));
}

/**
 * 从文本里抽产物路径。
 *
 * 三类都收：
 *   - 绝对路径 `/mnt/results/x.csv`；
 *   - `data_lake/...`（上游 A1 的固定数据目录，INV-02 之外的既有约定）；
 *   - 带分析常见扩展名的相对路径 `foo/bar.png`。
 *
 * 刻意**不收**裸文件名（`result.csv`）：模型在解释"我会生成一个 result.csv"时也会
 * 提到它，而那个文件并不存在。抽错的路径比漏抽更糟——用户点开一个 404 的产物后
 * 就不信整张图了。相对路径要求至少一个目录分隔符，正是这条规则的落点。
 */
const EXTENSIONS = "csv|tsv|txt|json|md|png|jpg|jpeg|svg|pdf|html|xlsx|zip|npy|npz|h5ad|rds|pkl|parquet|vcf|bed|fasta|fa|fq|bam";

const ARTIFACT_PATTERNS: RegExp[] = [
  // 绝对路径：至少一级目录 + 扩展名。`/tmp/x.csv` 也算（它就是真实路径）。
  new RegExp(`(?:^|[\\s(\\[\\"'\`])((?:/[\\w.@%+-]+){2,}\\.(?:${EXTENSIONS}))\\b`, "gi"),
  // data_lake 相对路径（容忍带不带扩展名）。
  /(?:^|[\s(\["'`])(data_lake\/[\w.@%+-]+(?:\/[\w.@%+-]+)*)/gi,
  // 带目录的相对路径 + 扩展名。
  new RegExp(`(?:^|[\\s(\\[\\"'\`])((?:[\\w.@%+-]+\\/)+[\\w.@%+-]+\\.(?:${EXTENSIONS}))\\b`, "gi"),
];

/** 最多记多少个产物：一份成员回答里出现 40 个文件已经不正常，再多就是日志噪声。 */
export const MAX_ARTIFACTS_PER_MEMBER = 40;

export function extractArtifactPaths(text: string): string[] {
  if (typeof text !== "string" || text.length === 0) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  for (const pattern of ARTIFACT_PATTERNS) {
    // 每次用新实例（带 g 的正则有 lastIndex 状态，复用会漏匹配）。
    const re = new RegExp(pattern.source, pattern.flags);
    for (let match = re.exec(text); match; match = re.exec(text)) {
      const value = (match[1] ?? "").trim();
      if (!value) continue;
      // 去掉尾部标点（模型常写 "见 a/b.csv，另有……"）。
      const cleaned = value.replace(/[，。；：、)】]+$/u, "").replace(/[.,;:]+$/, "");
      if (cleaned.length < 4) continue;
      if (seen.has(cleaned)) continue;
      seen.add(cleaned);
      found.push(cleaned);
      if (found.length >= MAX_ARTIFACTS_PER_MEMBER) return found;
    }
  }
  return found;
}

/** A1 事件 → trace 条目。`kind` 与事件 `type` 同名，读 trace 的人不需要查映射表。 */
export function eventToTrace(event: A1Event): TraceEntry {
  switch (event.type) {
    case "execute":
      return { kind: "execute", text: truncate(event.code, 1200) };
    case "observation":
      return { kind: "observation", text: truncate(event.text, 1200) };
    case "thinking":
      return { kind: "thinking", text: truncate(event.text, 600) };
    case "solution":
      return { kind: "solution", text: truncate(event.text, 1200) };
    case "parse_error":
      return { kind: "parse_error", text: truncate(event.text, 600) };
    default:
      return { kind: "event", text: "" };
  }
}

function truncate(text: string, max: number): string {
  if (typeof text !== "string") return "";
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join("") + "…";
}

/**
 * 串行化的 trace 落点。
 *
 * `emit` 是 async（`pump.ts` 的签名），而内核的 `onEvent` 是同步回调。直接
 * `void emit(...)` 会打乱顺序（多个 promise 交错的完成顺序不确定），而 trace 的
 * **顺序**正是"成员做了什么"的唯一证据。所以这里用一个串行队列：入队即触发 drain，
 * 每次只等前一个 emit 完成。
 */
function createTraceSink(emit: (entry: TraceEntry) => Promise<void>) {
  const queue: TraceEntry[] = [];
  let tail: Promise<void> = Promise.resolve();
  let failure: unknown = null;

  const drain = (): void => {
    if (queue.length === 0) return;
    const entry = queue.shift();
    if (!entry) return;
    tail = tail
      .then(() => emit(entry))
      .catch((error) => {
        // emit 失败（下游 store 写失败）不该让成员执行中断，但要留痕。
        failure = error;
        console.error("swarm_member_trace_emit_failed", { error: String(error).slice(0, 200) });
      })
      .then(() => drain());
  };

  return {
    push(entry: TraceEntry) {
      queue.push(entry);
      drain();
    },
    async flush(): Promise<void> {
      // `tail` 会随着 drain 延长，所以循环到队列空且 tail 结算为止。
      for (;;) {
        const current = tail;
        await current;
        if (queue.length === 0) break;
      }
      if (failure) console.error("swarm_member_trace_had_failures", { error: String(failure).slice(0, 200) });
    },
  };
}

/**
 * 构造 A1 成员执行器。
 *
 * 与 `SwarmMemberRunner` 一一对应；`budgetFen` 只用于日志（见文件头的计费说明）。
 */
export function createA1MemberRunner(deps: A1MemberRunnerDeps = {}): SwarmMemberRunner {
  const env = deps.env ?? process.env;
  const turn: A1TurnFn = deps.turn ?? ((input) => runKernelA1Turn(input));

  return async ({ member, prompt, budgetFen, emit }) => {
    const conversationId = member.conversationId;
    if (!conversationId) {
      // 成员没有子会话就没法执行：硬失败，且原因写进 trace，不静默换一个 id。
      await emit({ kind: "error", text: "member has no child session (conversationId empty); refusing to run" });
      return { ok: false, errorCode: "member_session_missing", error: "member has no child session" };
    }

    const sink = createTraceSink(async (entry) => emit(entry));
    sink.push({ kind: "start", text: `a1 turn for ${member.nodeName}${member.suffix ? ` / ${member.suffix}` : ""} (budget ${budgetFen} fen)` });

    try {
      const result = await turn({
        // 成员的全部指令是"上文"：内核把 query 当本轮问题、history 当对话历史。
        query: "",
        conversationId,
        history: [{ role: "user", content: prompt }],
        onEvent: (event) => sink.push(eventToTrace(event)),
        env,
        ...(deps.config ? { config: deps.config } : {}),
        ...(deps.timeoutMs ? { timeoutMs: deps.timeoutMs } : {}),
      });

      // 事件在 onEvent 里已入队；这里再按 `result.events` 的顺序补一遍是多余的，
      // 但回复文本里可能还有事件没覆盖到的产物路径，所以扫它。
      const artifacts = extractArtifactPaths([result.reply, ...result.events.map((event) => eventText(event))].join("\n"));
      for (const path of artifacts) sink.push({ kind: "artifact", text: path });
      sink.push({ kind: "done", text: `${result.rounds} round(s), ${result.events.length} event(s), ${artifacts.length} artifact(s)` });
      await sink.flush();

      const text = result.reply.trim();
      if (!text) {
        // 内核跑完了但一句结论都没有：结果对下游（synthesis / 下游成员）没有用，
        // 按失败处理，否则报告里会出现一个"完成但空白"的成员。
        return { ok: false, errorCode: "empty_reply", error: "the kernel turn returned an empty reply" };
      }
      return { ok: true, text };
    } catch (error) {
      await sink.flush();
      if (error instanceof KernelA1Error) {
        // `KernelA1Error.code` 已经是上游/内核的错误码，直接透传：pump 把它写进
        // member.errorCode，`child-tree` 与报告都按这个码解释失败原因。
        return { ok: false, errorCode: error.code, error: error.message };
      }
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, errorCode: "a1_kernel_transport_failed", error: message.slice(0, 300) };
    }
  };
}

/** 事件里可被路径扫描的那部分文本。`execute` 的代码里常常写着输出文件名。 */
function eventText(event: A1Event): string {
  switch (event.type) {
    case "execute":
      return event.code;
    case "observation":
    case "thinking":
    case "solution":
    case "parse_error":
      return event.text;
    default:
      return "";
  }
}
