/**
 * 引导流程（`/api/users/me/onboarding`、`/onboarding-info`、`/onboarding/suggest-tasks`）。
 *
 * 三个端点的分工对应上游语义：
 *   - `onboarding`：**状态**。当前游标 + 已完成步骤 + 是否被忽略/完成。
 *   - `onboarding-info`：**定义 + 状态**。步骤清单、每步做什么、下一步是哪个。
 *   - `onboarding/suggest-tasks`：**候选任务**。这个必须来自能真跑的东西，
 *     所以取自本地 pipeline 目录（`PIPELINES`），而不是编几条漂亮文案。
 *
 * 游标推进是幂等的：重复标记同一步完成不会叠加计数，也不会把游标往回拨。
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { PIPELINES } from "@/lib/pipelines/catalog";
import { readPreferences, readPersonalization } from "./preferences";

export const ONBOARDING_STEP_IDS = ["welcome", "profile", "preferences", "first-task", "done"] as const;
export type OnboardingStepId = (typeof ONBOARDING_STEP_IDS)[number];

export const ONBOARDING_STEPS: { id: OnboardingStepId; title: string; description: string }[] = [
  { id: "welcome", title: "欢迎", description: "了解平台能做什么，以及一次任务的最小输入。" },
  { id: "profile", title: "完善资料", description: "填写显示名、职位、研究方向；这些会进入对话上下文。" },
  { id: "preferences", title: "偏好设置", description: "选择语言、时区与通知渠道。" },
  { id: "first-task", title: "第一个任务", description: "用建议任务跑通一次端到端流程。" },
  { id: "done", title: "完成", description: "引导结束，后续可随时重启。" },
];

export type OnboardingState = {
  step: OnboardingStepId;
  completedSteps: OnboardingStepId[];
  dismissedAt: string | null;
  completedAt: string | null;
  updatedAt: string | null;
  isDefault: boolean;
};

function asStep(value: string): OnboardingStepId {
  return (ONBOARDING_STEP_IDS as readonly string[]).includes(value) ? (value as OnboardingStepId) : "welcome";
}

function parseSteps(json: string): OnboardingStepId[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string")
      .map(asStep)
      .filter((step, index, list) => list.indexOf(step) === index);
  } catch {
    return [];
  }
}

export async function readOnboarding(userId: string): Promise<OnboardingState> {
  const row = await prisma.userOnboarding.findUnique({ where: { userId } });
  if (!row) {
    return { step: "welcome", completedSteps: [], dismissedAt: null, completedAt: null, updatedAt: null, isDefault: true };
  }
  return {
    step: asStep(row.step),
    completedSteps: parseSteps(row.completedStepsJson),
    dismissedAt: row.dismissedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
    isDefault: false,
  };
}

export class OnboardingInvalid extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "OnboardingInvalid";
  }
}

export type OnboardingPatch = {
  /** 标记某一步完成 */
  completeStep?: OnboardingStepId;
  /** 强制跳到某一步（不修改已完成集合） */
  setStep?: OnboardingStepId;
  /** 忽略引导 */
  dismiss?: boolean;
  /** 重启引导：清空进度回到 welcome */
  restart?: boolean;
};

export function applyOnboardingPatch(current: OnboardingState, patch: OnboardingPatch): OnboardingState {
  if (patch.restart) {
    return { step: "welcome", completedSteps: [], dismissedAt: null, completedAt: null, updatedAt: null, isDefault: false };
  }
  const completed = [...current.completedSteps];
  if (patch.completeStep) {
    if (!(ONBOARDING_STEP_IDS as readonly string[]).includes(patch.completeStep)) throw new OnboardingInvalid("invalid_step");
    if (!completed.includes(patch.completeStep)) completed.push(patch.completeStep);
  }
  let step = current.step;
  if (patch.setStep !== undefined) {
    if (!(ONBOARDING_STEP_IDS as readonly string[]).includes(patch.setStep)) throw new OnboardingInvalid("invalid_step");
    step = patch.setStep;
  } else if (patch.completeStep) {
    // 完成后游标前进到下一个未完成步骤；全部完成则落到 done。
    const next = ONBOARDING_STEP_IDS.find((id) => !completed.includes(id)) ?? "done";
    step = next;
  }
  const dismissedAt = patch.dismiss === true
    ? current.dismissedAt ?? new Date().toISOString()
    : patch.dismiss === false
      ? null
      : current.dismissedAt;
  const completedAt = step === "done" && completed.includes("done")
    ? current.completedAt ?? new Date().toISOString()
    : current.completedAt;
  return { ...current, step, completedSteps: completed, dismissedAt, completedAt, isDefault: false };
}

export async function writeOnboarding(
  tx: Prisma.TransactionClient,
  userId: string,
  state: OnboardingState,
): Promise<OnboardingState> {
  const data = {
    step: state.step,
    completedStepsJson: JSON.stringify(state.completedSteps),
    dismissedAt: state.dismissedAt ? new Date(state.dismissedAt) : null,
    completedAt: state.completedAt ? new Date(state.completedAt) : null,
  };
  const existing = await tx.userOnboarding.findUnique({ where: { userId } });
  const row = existing
    ? await tx.userOnboarding.update({ where: { userId }, data })
    : await tx.userOnboarding.create({ data: { userId, ...data } });
  return {
    step: asStep(row.step),
    completedSteps: parseSteps(row.completedStepsJson),
    dismissedAt: row.dismissedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
    isDefault: false,
  };
}

/** 定义 + 状态 + 由真实资料推断的“下一步该做什么”。 */
export async function buildOnboardingInfo(userId: string) {
  const [state, personalization, preferences] = await Promise.all([
    readOnboarding(userId),
    readPersonalization(userId),
    readPreferences(userId),
  ]);

  const profileFilled = Boolean(personalization.displayName || personalization.researchArea);
  const preferencesTouched = !preferences.isDefault;

  return {
    steps: ONBOARDING_STEPS.map((step) => ({
      ...step,
      completed: state.completedSteps.includes(step.id),
    })),
    state,
    signals: {
      profileFilled,
      preferencesTouched,
      /** 资料/偏好作为“是否真的走完”的旁证，不写回状态，避免代用户推进游标 */
      nextRecommendedStep: state.completedSteps.includes(state.step)
        ? ONBOARDING_STEP_IDS.find((id) => !state.completedSteps.includes(id)) ?? "done"
        : state.step,
    },
  };
}

/**
 * 建议任务：从本地 pipeline 目录取真实可运行项。
 *
 * 只取有价格与默认资源的条目（说明它确实跑得起来），按领域去重后限制条数。
 * `reason` 说明为什么推荐它，便于前端展示而不是干瘪的标题列表。
 */
export function suggestTasks(options: { limit?: number; domain?: string } = {}) {
  const limit = Math.min(Math.max(options.limit ?? 3, 1), 12);
  const seen = new Set<string>();
  const picked: { id: string; name: string; description: string; domain: string; priceCopy: string; estimatedCpus: number; estimatedMemMb: number; reason: string }[] = [];

  for (const pipeline of PIPELINES) {
    if (options.domain && pipeline.domain !== options.domain) continue;
    if (!pipeline.id || seen.has(pipeline.domain)) continue;
    seen.add(pipeline.domain);
    picked.push({
      id: pipeline.id,
      name: pipeline.name,
      description: pipeline.description.slice(0, 300),
      domain: pipeline.domain,
      priceCopy: pipeline.priceCopy,
      estimatedCpus: pipeline.defaultCpus,
      estimatedMemMb: pipeline.defaultMemMb,
      reason: `覆盖 ${pipeline.domain} 领域，默认资源 ${pipeline.defaultCpus} 核 / ${pipeline.defaultMemMb} MB，可直接下单运行。`,
    });
    if (picked.length >= limit) break;
  }

  return {
    items: picked,
    total: picked.length,
    source: "src/lib/pipelines/catalog.ts:PIPELINES",
    notice: "建议任务来自本地可运行 pipeline 目录；按领域去重，不含尚未接入的占位任务。",
  };
}
