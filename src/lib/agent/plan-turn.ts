/**
 * Plan-only model turn for `plan_mode`.
 *
 * This is *not* the engine's execution turn: it makes exactly one completion
 * call, passes no tools, and ignores `tool_calls` if a provider returns them
 * anyway. The model's job is to write a plan a caller can approve, never to
 * claim it ran anything.
 *
 * The caller (`src/lib/api-keys/task-turn.ts`) owns the downgrade decision:
 * `null` here only means "no usable model-written plan", and whether that is
 * an explicit deterministic fallback or a `fallback_disabled` refusal is
 * decided there. So this module never throws `FallbackDisabledError` — a
 * swallowed provider error must not be misreported as a policy refusal.
 */

import { chatCompletion, hasConfiguredLlm, overrideLlmConfig } from "@/lib/agent/llm-client";

/** Hard ceiling on the draft body; matches the approval-turn input bound. */
export const MAX_PLAN_CHARS = 6_000;
/** Anything shorter is not a plan (protects against empty/tool-only replies). */
export const MIN_PLAN_CHARS = 40;
/** `max_tokens` bound for the one call; the character slice is the real cap. */
const PLAN_MAX_OUTPUT_TOKENS = 4_096;
/** Instructions are bounded so a huge prompt cannot blow up the plan call. */
const PROMPT_MAX_CHARS = 8_000;

const SYSTEM_PROMPT = [
  "你是「计划撰写」助手，只写计划，不执行任何工具，也不产生任何运行结果。",
  "任务：为下面这条科研指令写一份可审批、可验收的执行计划。",
  "步骤格式照上游 biomni 的计划约定（`upstream/biomni/biomni/agent/a1.py` 的",
  "「make a plan first … Format your plan as a checklist with empty checkboxes」，",
  "执行期按 `react.py` 的 Research Plan 逐步勾选），必须是带空复选框的编号清单。",
  "严格按以下 Markdown 结构输出，不要输出结构以外的内容：",
  "",
  "# <计划标题>",
  "## 目标",
  "（一句话说明要达成什么）",
  "## 步骤",
  "1. [ ] **<步骤名>** — 做什么：<这一步具体做什么>；验收标准：<怎样算这一步通过>",
  "2. [ ] **<步骤名>** — 做什么：…；验收标准：…",
  "（共 3–6 步，全部保持 [ ] 未勾选：计划尚未执行）",
  "## 风险与待确认",
  "- <数据、方法或环境层面的风险，以及需要调用方确认的假设>",
  "## 预期产物",
  "- <最终交付的产物清单>",
  "",
  "硬性要求：",
  "- 只描述将要做什么。禁止声称任何步骤已经执行，禁止写「已完成」「已运行」「已获得结果」，复选框一律保持 [ ]。",
  "- 禁止编造数值、统计量、文件名或样本数；指令没有给出的输入写进「风险与待确认」。",
  "- 不要调用工具，不要输出 JSON，不要使用代码围栏。",
].join("\n");

export type ModelPlanDraft = { markdown: string; provenance: "model" };

/**
 * Ask the model to write a plan. Returns `null` when no model is configured,
 * when the provider fails, or when the reply is too short to be a plan.
 *
 * One call, no tools, low temperature. Never executes anything.
 */
export async function draftPlanWithModel(input: {
  prompt: string;
  userId?: string;
  signal?: AbortSignal;
  disableFallbacks?: boolean;
}): Promise<ModelPlanDraft | null> {
  if (!hasConfiguredLlm()) return null;
  // Resolve explicitly: a broken deployment config is "no usable model" here,
  // and the caller decides whether that degrades or refuses.
  let config;
  try {
    config = overrideLlmConfig({ temperature: 0.2, timeoutMs: 30_000 });
  } catch {
    return null;
  }
  const bounded = {
    ...config,
    maxOutputTokens: Math.min(config.maxOutputTokens ?? PLAN_MAX_OUTPUT_TOKENS, PLAN_MAX_OUTPUT_TOKENS),
  };
  try {
    const result = await chatCompletion({
      signal: input.signal,
      config: bounded,
      // No `tools` on purpose: a plan turn must never call one. `chatCompletion`
      // will not parse tool_calls, so even a provider that returns them yields
      // no usable text and falls through to `null` below.
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: input.prompt.slice(0, PROMPT_MAX_CHARS) },
      ],
    });
    const markdown = (result.message.content ?? "").trim();
    if (markdown.length < MIN_PLAN_CHARS) return null;
    return { markdown: markdown.slice(0, MAX_PLAN_CHARS), provenance: "model" };
  } catch {
    return null;
  }
}
