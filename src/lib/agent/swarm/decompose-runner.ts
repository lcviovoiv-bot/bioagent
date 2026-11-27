/**
 * 把 `lead.decompose` 接到既有 `SubagentRunner` 上。
 *
 * 和 `runner.ts` 一个道理：swarm 不自带模型路径。`swarmRunnerFromEnv` 复用的是
 * 「成员」的形态，这里需要的是更早一步——还没有成员，只有一句目标和一段提示词。
 * 因此这里临时造一条 `SubagentTaskRecord`（runner 只认这个形状），走同一套
 * tier→模型解析、token 计费、缺账单 fail-closed，然后把结果折回 `SwarmPlanner`。
 *
 * 一个已知的粗糙处：这条记录不属于 `SubagentTask` 表，`id` 是临时 uuid，
 * 因此 decompose 的这次调用在「子任务」列表里不可见，只在账单上可见。
 * 这是有意的取舍——计划生成不是一次可回放的研究步骤，把它写进子任务表会
 * 让「8 个子任务上限」这条对话面成本闸对 swarm 也生效。
 *
 * 开关沿用 `BIOMNI_SUBAGENT_RUNNER=default`：没配执行器的部署连计划都生成不了，
 * 与 pump 在认领前 503 是同一条口径。
 */
import { subagentRunnerFromEnv } from "../subagent-runner-default";
import type { SubagentTaskRecord } from "../subagent-executor";
import type { SwarmPlanner } from "./decompose";

export interface PlannerOwner {
  userId: string;
  /**
   * 计费挂靠的父 run。聊天轮（`lead.decompose` 作为 agent 工具）没有父 run，
   * 此时为 `null`：计费改由 `conversationId` 指向的会话账单承担，
   * 父上下文摘要退化为空串，不编一个假的 run id。
   */
  parentRunId: string | null;
  conversationId: string | null;
}

export function swarmPlannerFromEnv(
  owner: PlannerOwner,
  env: NodeJS.ProcessEnv = process.env,
): SwarmPlanner | null {
  const inner = subagentRunnerFromEnv(env);
  if (!inner) return null;

  return async ({ prompt, budgetFen }) => {
    const now = new Date();
    const record: SubagentTaskRecord = {
      id: `swarm-plan-${owner.parentRunId ?? owner.conversationId ?? "chat"}-${now.getTime()}`,
      userId: owner.userId,
      parentRunId: owner.parentRunId ?? "",
      conversationId: owner.conversationId,
      seq: 1,
      name: "swarm.plan",
      role: "lead",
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

    const result = await inner({ task: record, budgetFen, emit: async () => {} });
    if (result.ok) return { ok: true, text: result.text };
    return { ok: false, errorCode: result.errorCode ?? "planner_failed" };
  };
}
