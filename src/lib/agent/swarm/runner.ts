/**
 * Bridge between a swarm member and the existing subagent runner.
 *
 * The swarm does **not** get its own model path. It reuses `SubagentRunner`
 * (`subagent-runner-default.ts`), which already owns three things we would
 * otherwise re-implement badly: the tier → model resolution, the token-fen billing
 * against the parent conversation's bill, and the fail-closed behaviour when no
 * bill is running.
 *
 * What is adapted is only the *record*: that runner takes a `SubagentTaskRecord`,
 * because it was written for the dialogue-level child task. A swarm member is not a
 * `SubagentTask` (the 8-per-run ceiling lives in that table and must not become a
 * swarm limit), so this module builds the shape the runner reads — user, parent
 * run, conversation, role, prompt, budget — from a `SwarmMember` row. The runner
 * never learns the difference, and no field of the swarm tables leaks into it.
 *
 * Enablement is the same switch: `BIOMNI_SUBAGENT_RUNNER=default`. Without it this
 * returns `null` and the pump refuses to claim anything, so a deployment that has
 * not opted in cannot spend by accident.
 */
import { subagentRunnerFromEnv, type DefaultSubagentRunnerDeps } from "../subagent-runner-default";
import type { SubagentTaskRecord } from "../subagent-executor";
import type { SwarmMemberRunner } from "./pump";

/** The runner only uses `seq` for display; ordinals are 0-based, humans are not. */
function seqFor(member: { ordinal: number }): number {
  return Math.max(1, member.ordinal + 1);
}

export function swarmRunnerFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  deps: Omit<DefaultSubagentRunnerDeps, "env"> = {},
): SwarmMemberRunner | null {
  const inner = subagentRunnerFromEnv(env, deps);
  if (!inner) return null;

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
