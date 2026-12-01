/**
 * Bridge between a swarm member and the model path — plus the executor switch.
 *
 * 两条执行器路径（`BIOMNI_SWARM_MEMBER_EXECUTOR`）：
 *
 * - **`subagent`（默认，保持现行为）**：复用 `SubagentRunner`
 *   (`subagent-runner-default.ts`)，它已经拥有三件我们不想重写的事：档位 → 模型
 *   解析、按父会话账单计 token 费、没有账单时 fail-closed。适配的只是**记录**：
 *   那个 runner 吃 `SubagentTaskRecord`（为对话级子任务写的），而 swarm 成员不是
 *   `SubagentTask`（那张表有 8/run 的上限，不能变成 swarm 的上限），所以这里从
 *   `SwarmMember` 行拼出它要的形状。runner 永远不知道差别，swarm 表也不往它里面渗。
 *
 * - **`a1`**：走真实工具执行（`member-a1-runner.ts` → A1 内核 turn）。这是本轮
 *   要补的能力缺口：商业版成员是子 session + 真执行环境（INV-02 §2 M3），只写散文
 *   的成员在 `child-tree` 里点开是空的。
 *
 * 默认仍是 `subagent`：a1 需要 `BIOMNI_A1_KERNEL_URL/TOKEN`，没配的部署不该因为
 * 选了 a1 就静默变哑。所以"选了 a1 但内核未配置" → **回退 subagent 并在 trace 里
 * 写明降级原因**（`kind: "fallback"`）。降级必须留痕：一个悄悄降级的执行器会让
 * "为什么没有产物"变成一个无法回答的问题。
 */
import { subagentRunnerFromEnv, type DefaultSubagentRunnerDeps } from "../subagent-runner-default";
import type { SubagentTaskRecord } from "../subagent-executor";
import type { SwarmMemberRunner } from "./pump";
import { a1KernelAvailable, createA1MemberRunner, type A1TurnFn } from "./member-a1-runner";
import { kernelA1Config } from "../biomni/a1-kernel-transport";

/** 执行器选择的环境变量。 */
export const MEMBER_EXECUTOR_ENV = "BIOMNI_SWARM_MEMBER_EXECUTOR";

export type SwarmMemberExecutor = "a1" | "subagent";

/** 默认执行器：与本轮之前的唯一行为一致。 */
export const DEFAULT_MEMBER_EXECUTOR: SwarmMemberExecutor = "subagent";

/**
 * 解析执行器。
 *
 * 只认两个值，其余（含拼错、空、大小写混写）一律回落默认值并**记一行日志**：
 * 静默忽略一个拼错的 env 会让人以为"我明明配了 a1"。
 */
export function swarmMemberExecutor(env: NodeJS.ProcessEnv = process.env): SwarmMemberExecutor {
  const raw = env[MEMBER_EXECUTOR_ENV]?.trim().toLowerCase();
  if (!raw) return DEFAULT_MEMBER_EXECUTOR;
  if (raw === "a1") return "a1";
  if (raw === "subagent") return "subagent";
  console.error("swarm_member_executor_unknown", { value: raw, fallingBackTo: DEFAULT_MEMBER_EXECUTOR });
  return DEFAULT_MEMBER_EXECUTOR;
}

/** The runner only uses `seq` for display; ordinals are 0-based, humans are not. */
function seqFor(member: { ordinal: number }): number {
  return Math.max(1, member.ordinal + 1);
}

export interface SwarmRunnerDeps extends Omit<DefaultSubagentRunnerDeps, "env"> {
  /** 注入的 A1 turn 实现（测试用；生产不传，走真实 `runKernelA1Turn`）。 */
  a1Turn?: A1TurnFn;
  /** 显式内核配置（测试用）。 */
  a1Config?: ReturnType<typeof kernelA1Config>;
}

/** subagent 路径的适配（原有行为，逐行保留）。 */
function subagentMemberRunner(inner: NonNullable<ReturnType<typeof subagentRunnerFromEnv>>): SwarmMemberRunner {
  return async ({ run, member, prompt, budgetFen, emit }) => {
    const now = new Date();
    const record: SubagentTaskRecord = {
      id: member.id,
      userId: run.userId,
      parentRunId: run.parentRunId,
      conversationId: run.conversationId,
      seq: seqFor(member),
      name: `${member.nodeName}${member.suffix ? ` / ${member.suffix}` : ""}`,
      role: member.role,
      prompt,
      status: "running",
      resultText: "",
      errorCode: "",
      traceJson: "[]",
      budgetFen,
      depth: 1,
      createdAt: now,
      startedAt: now,
      finishedAt: null,
    };

    const result = await inner({ task: record, budgetFen, emit: async (step) => emit(step) });
    if (result.ok) return { ok: true, text: result.text };
    return { ok: false, errorCode: result.errorCode ?? "runner_error", error: result.error };
  };
}

/**
 * 按 env 选执行器。
 *
 * 返回 null 的语义与之前一致："这个部署没配执行器" → pump 拒绝花任何钱
 * （`pump.ts` 会返回 503 `runner_unavailable`，而不是领了成员再卡住）。
 *
 * 唯一的例外：选了 `a1` 但内核没配、**同时** subagent 也没配 → 返回一个"每次调用
 * 都失败"的 runner，而不是 null。理由：用户显式选了 a1，得到一句
 * `a1_kernel_unconfigured` 比得到一个 503「没有执行器」更接近他做过的操作。
 */
export function swarmRunnerFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  deps: SwarmRunnerDeps = {},
): SwarmMemberRunner | null {
  const executor = swarmMemberExecutor(env);
  const { a1Turn, a1Config, ...subagentDeps } = deps;
  const inner = subagentRunnerFromEnv(env, subagentDeps);

  if (executor === "a1") {
    const config = a1Config ?? kernelA1Config(env);
    if (!a1KernelAvailable(env, config ?? undefined)) {
      // 降级：写明原因，然后走 subagent（若它也没配，见下面的兜底 runner）。
      const reason = "a1 kernel not configured (BIOMNI_A1_KERNEL_URL/TOKEN missing)";
      if (inner) {
        const fallback = subagentMemberRunner(inner);
        return async (input) => {
          await input.emit({ kind: "fallback", text: `${MEMBER_EXECUTOR_ENV}=a1 but ${reason}; running on subagent` });
          return fallback(input);
        };
      }
      console.error("swarm_member_executor_unconfigured", { executor, reason });
      return async ({ emit }) => {
        await emit({ kind: "error", text: `${MEMBER_EXECUTOR_ENV}=a1 but ${reason}, and no subagent runner is configured` });
        return {
          ok: false,
          errorCode: "runner_unavailable",
          error: `a1 requested but ${reason}; no subagent fallback configured`,
        };
      };
    }

    const a1Runner = createA1MemberRunner({ turn: a1Turn, env, ...(config ? { config } : {}) });
    if (!inner) return a1Runner;
    // a1 执行失败时**不**自动改走 subagent 重跑：那会让同一次 turn 可能被计费两次、
    // 并让"失败原因"变得不可信。只在配置缺失（上面那条）时降级。
    return a1Runner;
  }

  if (!inner) return null;
  return subagentMemberRunner(inner);
}
