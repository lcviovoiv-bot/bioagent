/**
 * 商业化三层口径的单一事实来源（对齐上游 entitlement 的日 credit 契约）。
 *
 * 三层互相正交，任何一层都不得偷偷替另一层付钱：
 *
 *   1. **Free 日额度** —— 每天 40 个 usage credit，到顶**硬阻断**（不是降级、
 *      不是转预付、不是排队）。上游 `entitlement.daily_usage` 的实测形状是
 *      `{daily_credit_usage, daily_limit: 40, remaining, usage_percent,
 *      timezone: "Asia/Shanghai", hard_block_limit: 40, hard_blocked, limits[]}`
 *      （`docs/biomni-parity/evidence-20261125/swarm/entitlement.json`）。
 *   2. **Pro / Team 席位订阅** —— Pro 是 10x Free（400 credit/日）；Team 按席位
 *      计价，每席位拿同样的 400 credit/日。席位权益与钱包余额无关。
 *   3. **prepaid 预付额度包** —— 钱包余额是独立资金池。日额度用完**不会**自动
 *      转扣预付（定价页对用户的承诺，见 `src/app/pricing/page.tsx` 的
 *      「独立预付额度」一节）。是否开放预付由 `prepaid-credits` flag 决定。
 *
 * 「1 credit 值多少分」这件事只在这里定义一次：**1 usage credit = 2.5 分**。
 * 用整数「厘 credit」（1 credit = 100 厘）承载，所以 40 credit = 4000 厘
 * = 100 分 = ¥1.00，Pro 400 credit = ¥10.00/日，与改造前的 fen 预算逐分相等
 * —— 换单位不改钱，避免「对齐上游」变成偷偷调价。
 *
 * 注意与 `src/lib/money.ts` 的 `FEN_PER_CREDIT`（1 充值 credit = ¥1）区分：
 * 那是**钱包充值单位**，这里的是**日用量单位**。两者同名不同义，故本模块
 * 一律写 `usage credit`，不写裸 `credit`。
 */

import { SUBSCRIPTION_POLICY } from "@/lib/billing/subscription-policy";

export type PlanId = "free" | "pro" | "team";

/** 1 usage credit = 2.5 分 → 1 分 = 40 厘 credit。整数运算，不落浮点。 */
export const CENTI_CREDITS_PER_FEN = 40;
export const CENTI_CREDITS_PER_CREDIT = 100;

/** 每日 usage credit 上限：Free 40（硬阻断），Pro / Team 各 400（10x）。 */
export const DAILY_USAGE_CREDITS: Readonly<Record<PlanId, number>> = {
  free: 40,
  pro: 400,
  team: 400,
};

/**
 * 上游 flag 契约（`chunks__2605` 模块 34226 的常量表，见 INV-06 §1.2）。
 * 这里只声明我消费的两个键，不复制整张表——flag 表归 flags 模块所有。
 */
export const QUOTA_FLAG_KEYS = {
  prepaidCredits: "prepaid-credits",
  creditQueueRemoval: "credit-queue-removal",
} as const;

export type QuotaFlagKey = (typeof QUOTA_FLAG_KEYS)[keyof typeof QUOTA_FLAG_KEYS];

/**
 * 我需要的两个 flag 的取值。
 *
 * 故意做成入参而不是在这里读 `src/lib/flags.ts`：flag 的读取与默认值归
 * flags 模块（以及它背后的 `/v2/flags` 评估），计费不该在内部偷偷二次判定。
 * 没接线时全部按「关」处理，也就是最保守的形态：
 * 不开放预付、超限一律排队而不是立刻抛错。
 */
export type QuotaFlags = {
  prepaidCredits: boolean;
  creditQueueRemoval: boolean;
};

export const DEFAULT_QUOTA_FLAGS: QuotaFlags = {
  prepaidCredits: false,
  creditQueueRemoval: false,
};

/**
 * 把 `/v2/flags` 风格的评估对象收敛成 `QuotaFlags`。
 *
 * 上游的 flag 值是 `{key, value, reason}` 且 `value: boolean|string`，判定为
 * `value === true`（字符串 "true"/"false" 都不算真，见 INV-06 §1.1）。这里保持
 * 同样的严格性：只认布尔 `true`。
 */
export function quotaFlagsFrom(
  evaluate: (key: QuotaFlagKey) => unknown,
): QuotaFlags {
  const on = (key: QuotaFlagKey) => evaluate(key) === true;
  return {
    prepaidCredits: on(QUOTA_FLAG_KEYS.prepaidCredits),
    creditQueueRemoval: on(QUOTA_FLAG_KEYS.creditQueueRemoval),
  };
}

export class QuotaInputError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "QuotaInputError";
  }
}

function assertFen(fen: number): void {
  if (!Number.isSafeInteger(fen) || fen < 0) throw new QuotaInputError("quota_fen_invalid");
}

/** 分 → 厘 usage credit（整数，精确：1 分恰好 40 厘）。 */
export function fenToCentiCredits(fen: number): number {
  assertFen(fen);
  return fen * CENTI_CREDITS_PER_FEN;
}

/** 厘 usage credit → 分（可能有余数，向**上**取整，宁可多算不可少算）。 */
export function centiCreditsToFen(centi: number): number {
  if (!Number.isSafeInteger(centi) || centi < 0) throw new QuotaInputError("quota_centi_invalid");
  return Math.ceil(centi / CENTI_CREDITS_PER_FEN);
}

export function creditsToCentiCredits(credits: number): number {
  if (!Number.isSafeInteger(credits) || credits < 0) throw new QuotaInputError("quota_credits_invalid");
  return credits * CENTI_CREDITS_PER_CREDIT;
}

/** 厘 → credit 数值（保留两位，供展示；不参与任何判定）。 */
export function centiCreditsToCredits(centi: number): number {
  if (!Number.isSafeInteger(centi) || centi < 0) throw new QuotaInputError("quota_centi_invalid");
  return centi / CENTI_CREDITS_PER_CREDIT;
}

/** "37.60 / 40" 这种展示串；余量永远不进位到「看起来还有额度」。 */
export function formatUsageCredits(centi: number): string {
  const credits = centiCreditsToCredits(centi);
  return credits.toFixed(2);
}

export type DailyQuota = {
  plan: PlanId;
  limitCredits: number;
  limitCentiCredits: number;
  /** 分预算等价物：Free 100 分、Pro/Team 1000 分。 */
  fenBudget: number;
  queueCapacity: number;
  /** Free 恒为硬阻断；Pro/Team 由 `credit-queue-removal` 决定。 */
  hardBlockAtLimit: boolean;
  resetTimeZone: string;
  resetAt: string;
};

const POLICY_BY_PLAN = {
  free: SUBSCRIPTION_POLICY.plans.free,
  pro: SUBSCRIPTION_POLICY.plans.pro,
  team: SUBSCRIPTION_POLICY.plans.team,
} as const;

function planPolicy(plan: PlanId) {
  const entry = POLICY_BY_PLAN[plan];
  if (!entry) throw new QuotaInputError("quota_plan_unknown");
  return entry;
}

/**
 * 一个档位的日额度。
 *
 * `hardBlockAtLimit` 在 Free 上恒为 true：上游 entitlement 把 Free 的
 * `hard_block_limit` 直接标成 40，说明 Free 到顶就是拒绝，不是排队。
 * Pro/Team 默认仍可排队（`pendingQueueCapacity`），当 `credit-queue-removal`
 * 打开时也改为硬阻断——这正是那个 flag 的语义。
 */
export function dailyQuota(plan: PlanId, flags: QuotaFlags = DEFAULT_QUOTA_FLAGS): DailyQuota {
  const policy = planPolicy(plan);
  const limitCredits = DAILY_USAGE_CREDITS[plan];
  return {
    plan,
    limitCredits,
    limitCentiCredits: creditsToCentiCredits(limitCredits),
    fenBudget: plan === "free" ? 100 : 1_000,
    queueCapacity: plan === "free" ? 0 : policy.pendingQueueCapacity,
    hardBlockAtLimit: plan === "free" || flags.creditQueueRemoval,
    resetTimeZone: SUBSCRIPTION_POLICY.resetTimeZone,
    resetAt: SUBSCRIPTION_POLICY.resetAt,
  };
}

export type QuotaState = "ok" | "hard_blocked" | "queued";

export type DailyQuotaDecision = {
  plan: PlanId;
  state: QuotaState;
  /** 请求是否被接受：`ok` 立即跑，`queued` 接受但要等窗口重置。 */
  allowed: boolean;
  /** 被排到队列（接受但延后），与 `hardBlocked` 互斥。 */
  deferred: boolean;
  hardBlocked: boolean;
  queued: boolean;
  limitCredits: number;
  usedCentiCredits: number;
  usedCredits: number;
  remainingCentiCredits: number;
  remainingCredits: number;
  percent: number;
  fenBudget: number;
  /** 这一单由谁付：日额度。预付**永远**要用户显式选择，不会被自动拉起。 */
  funding: "subscription";
  /** 预付池是否可作为显式替代资金（只影响 UI 提示，不影响本判定）。 */
  prepaidAvailable: boolean;
};

/**
 * 判定一次「新分析」能不能开跑。
 *
 * 三条不变量：
 *  1. `used >= limit` 即不可放行（>= ，不是 > ；上游 `hard_blocked` 在恰好用满时
 *     已经为 true）。
 *  2. Free 到顶直接硬阻断，不排队——排队等于变相延长免费额度。
 *  3. 超限既不自动扣预付，也不静默降级；`prepaidAvailable` 只是给 UI 一个
 *     「你可以自己充值后重试」的提示位。
 */
export function evaluateDailyQuota(input: {
  plan: PlanId;
  usedFen: number;
  flags?: QuotaFlags;
  pendingCount?: number;
}): DailyQuotaDecision {
  const flags = input.flags ?? DEFAULT_QUOTA_FLAGS;
  const quota = dailyQuota(input.plan, flags);
  const usedCenti = fenToCentiCredits(input.usedFen);
  const pending = input.pendingCount ?? 0;
  if (!Number.isSafeInteger(pending) || pending < 0) throw new QuotaInputError("quota_pending_invalid");

  const exhausted = usedCenti >= quota.limitCentiCredits;
  const remainingCenti = Math.max(0, quota.limitCentiCredits - usedCenti);
  const percent =
    quota.limitCentiCredits > 0
      ? Math.min(100, Math.round((usedCenti / quota.limitCentiCredits) * 100))
      : 0;

  let state: QuotaState = "ok";
  if (exhausted) {
    state = !quota.hardBlockAtLimit && pending < quota.queueCapacity ? "queued" : "hard_blocked";
  }

  return {
    plan: input.plan,
    state,
    // 排队是「接受，延后执行」；只有硬阻断才算拒绝。把排队也算拒绝会让前端
    // 把「已受理」显示成错误。
    allowed: state !== "hard_blocked",
    deferred: state === "queued",
    hardBlocked: state === "hard_blocked",
    queued: state === "queued",
    limitCredits: quota.limitCredits,
    usedCentiCredits: usedCenti,
    usedCredits: centiCreditsToCredits(usedCenti),
    remainingCentiCredits: remainingCenti,
    remainingCredits: centiCreditsToCredits(remainingCenti),
    percent,
    fenBudget: quota.fenBudget,
    funding: "subscription",
    prepaidAvailable: flags.prepaidCredits,
  };
}

export class DailyQuotaExceededError extends Error {
  readonly code = "daily_usage_limit_reached" as const;
  constructor(readonly decision: DailyQuotaDecision) {
    super(
      decision.plan === "free"
        ? `今日免费版用量已达 ${decision.usedCredits.toFixed(2)}/${decision.limitCredits} credit，将在 00:00（Asia/Shanghai）重置。升级到 Pro 可提高到 10 倍额度。`
        : `今日用量已达 ${decision.usedCredits.toFixed(2)}/${decision.limitCredits} credit，将在 00:00（Asia/Shanghai）重置。`,
    );
    this.name = "DailyQuotaExceededError";
  }
}

/**
 * 开跑前的闸门。
 *
 * 只有**硬阻断**会抛：排队是接受（请求会等窗口重置后执行），把它抛成异常会让
 * 调用方以为提交失败。需要区分「立即跑」与「排队」的调用方读
 * `decision.state` / `decision.deferred` 即可。
 */
export function assertDailyQuota(input: {
  plan: PlanId;
  usedFen: number;
  flags?: QuotaFlags;
  pendingCount?: number;
}): DailyQuotaDecision {
  const decision = evaluateDailyQuota(input);
  if (decision.hardBlocked) throw new DailyQuotaExceededError(decision);
  return decision;
}

/**
 * 上游 `entitlement` 的同形视图（字段名逐字对齐，含 `hard_block_limit`）。
 *
 * 存在的理由：联调与回放工具都在按上游键名读这份对象，若我方另起一套命名，
 * 每个消费方都要写一次适配层。
 */
export type EntitlementView = {
  pricing_tier: PlanId;
  enforced: true;
  exhausted: boolean;
  free_tier_enabled: boolean;
  pro_plan_enabled: true;
  daily_usage: {
    daily_credit_usage: number;
    daily_limit: number;
    remaining: number;
    usage_percent: number;
    timezone: string;
    hard_block_limit: number;
    hard_blocked: boolean;
    shared: null;
    limits: Array<{
      period: "daily";
      credit_usage: number;
      limit: number;
      remaining: number;
      usage_percent: number;
      resets_at: string;
    }>;
  };
};

export function entitlementView(input: {
  plan: PlanId;
  usedFen: number;
  flags?: QuotaFlags;
  now: Date;
  resetsAt: string;
  pendingCount?: number;
}): EntitlementView {
  const decision = evaluateDailyQuota(input);
  const quota = dailyQuota(input.plan, input.flags ?? DEFAULT_QUOTA_FLAGS);
  return {
    pricing_tier: input.plan,
    enforced: true,
    exhausted: decision.hardBlocked,
    free_tier_enabled: true,
    pro_plan_enabled: true,
    daily_usage: {
      daily_credit_usage: Number(decision.usedCredits.toFixed(2)),
      daily_limit: quota.limitCredits,
      remaining: Number(decision.remainingCredits.toFixed(2)),
      usage_percent: decision.percent,
      timezone: quota.resetTimeZone,
      hard_block_limit: quota.limitCredits,
      hard_blocked: decision.hardBlocked,
      shared: null,
      limits: [
        {
          period: "daily",
          credit_usage: Number(decision.usedCredits.toFixed(2)),
          limit: quota.limitCredits,
          remaining: Number(decision.remainingCredits.toFixed(2)),
          usage_percent: decision.percent,
          resets_at: input.resetsAt,
        },
      ],
    },
  };
}
