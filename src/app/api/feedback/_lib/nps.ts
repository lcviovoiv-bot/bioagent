/**
 * NPS（0–10 推荐度）的评分、周期去重与 flag 判定。
 *
 * 现状：`src/components/workbench/biomni/task/NpsSurvey.tsx` 已经把评分包装成一条
 * 普通 feedback（`title: "NPS 8/10"`，会话 id 塞进 content 文本）投到
 * `POST /api/feedback`。这条路能跑，但两件事没底：
 *
 *  1. **会话没有结构化关联** —— 会话 id 只活在 `content` 的散文里，ops 想按会话
 *     聚合要看正则；报告人也无法回看「这条评分是哪个任务给的」。
 *  2. **没有去重** —— 清一次 localStorage 就能再投一次，同一个人一天可以刷满
 *     NPS 均值。
 *
 * 这里把两件事都收成显式契约：
 *  * 评分落 `NpsResponse`，唯一键 `(userId, periodKey)`，**按用户按周期**去重；
 *  * 周期用 Asia/Shanghai 的自然季度（`2026-Q4`），与日额度的重置时区一致；
 *  * 是否收集由 `product-nps` flag 决定（flag 关掉连读都不该暴露问卷）。
 *
 * 老路径仍然兼容：`detectNpsTitle()` 认得 `NPS 8/10` 这种标题，所以已发布的前端
 * 不升级也不会绕过校验。
 */

export const NPS_SCORE_MIN = 0;
export const NPS_SCORE_MAX = 10;

/** 上游 flag 键（INV-06 §1.2 的常量表成员）。 */
export const PRODUCT_NPS_FLAG = "product-nps";

export type NpsBand = "promoter" | "passive" | "detractor";

export type NpsStore = {
  /** 本周期内该用户的评分（有则视为已答）。 */
  findForPeriod: (input: { userId: string; periodKey: string }) => Promise<{ score: number } | null>;
  /** 写入一条评分；唯一键冲突由调用方转成 `deduped`。 */
  insert: (input: {
    id: string;
    userId: string;
    conversationId: string | null;
    score: number;
    periodKey: string;
    createdAt: Date;
  }) => Promise<void>;
};

export class NpsInputError extends Error {
  constructor(
    readonly code: "nps_score_invalid" | "nps_disabled" | "nps_conversation_invalid",
    message: string,
  ) {
    super(message);
    this.name = "NpsInputError";
  }
}

export function isNpsScore(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= NPS_SCORE_MIN && value <= NPS_SCORE_MAX;
}

/** 0–6 贬损、7–8 中立、9–10 推荐（NPS 的标准分段）。 */
export function npsBand(score: number): NpsBand {
  if (!isNpsScore(score)) throw new NpsInputError("nps_score_invalid", "NPS 评分必须是 0–10 的整数");
  if (score >= 9) return "promoter";
  if (score >= 7) return "passive";
  return "detractor";
}

/**
 * Asia/Shanghai 的自然季度键：`2026-Q4`。
 *
 * 用季度而不是「最近 90 天滚动窗口」：滚动窗口要按用户存上次作答时间，去重靠
 * 比较而非唯一键，一旦并发两笔就都写进去了；季度键可以交给数据库唯一约束。
 */
export function npsPeriodKey(now: Date, timeZone = "Asia/Shanghai"): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  if (!Number.isSafeInteger(year) || !Number.isSafeInteger(month)) throw new NpsInputError("nps_score_invalid", "无法解析当前周期");
  return `${year}-Q${Math.floor((month - 1) / 3) + 1}`;
}

/**
 * `product-nps` 开关。
 *
 * 读取器故意留在本模块：flags 模块（A05）拥有键名与评估，但「没接线时算开还是
 * 算关」是业务决定。这里默认**开**——问卷已经在线，默认关等于把已发布的功能
 * 静默摘掉；要关就显式把 `BIOMNI_FLAG_PRODUCT_NPS` 设成 `"false"`。
 */
export function productNpsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.BIOMNI_FLAG_PRODUCT_NPS?.trim().toLowerCase();
  if (raw === "false" || raw === "0" || raw === "off") return false;
  return true;
}

/** 从旧前端那条 `NPS 8/10` 标题里认出评分。认不出就返回 null（当普通反馈）。 */
export function detectNpsTitle(title: string): number | null {
  // 大小写不敏感：已发布的前端写 "NPS 8/10"，但用户手打的标题可能写成 "nps 8/10"，
  // 同一个意思不该因为大小写被当成普通反馈塞进队列。
  const match = /^NPS\s+(\d{1,2})\s*\/\s*10$/i.exec(title.trim());
  if (!match) return null;
  const score = Number(match[1]);
  return isNpsScore(score) ? score : null;
}

export function npsFeedbackTitle(score: number): string {
  if (!isNpsScore(score)) throw new NpsInputError("nps_score_invalid", "NPS 评分必须是 0–10 的整数");
  return `NPS ${score}/10`;
}

export type NpsRecordResult = {
  created: boolean;
  deduped: boolean;
  score: number;
  band: NpsBand;
  periodKey: string;
  conversationId: string | null;
};

/**
 * 记一条评分。同周期已答则**不写**，返回 `deduped: true` 并带回原分数。
 *
 * 返回原分数而不是 409：问卷是「答一次就算」，重复点击不该让用户看到报错；
 * 但运营侧需要知道这次没有新增样本，所以 `created` 与 `deduped` 分开给。
 */
export async function recordNps(
  store: NpsStore,
  input: {
    id: string;
    userId: string;
    score: unknown;
    conversationId?: string | null;
    now?: Date;
    enabled?: boolean;
  },
): Promise<NpsRecordResult> {
  if (input.enabled === false) throw new NpsInputError("nps_disabled", "NPS 问卷当前未开放");
  if (!isNpsScore(input.score)) throw new NpsInputError("nps_score_invalid", "NPS 评分必须是 0–10 的整数");
  const now = input.now ?? new Date();
  const periodKey = npsPeriodKey(now);
  const conversationId = input.conversationId ?? null;

  const existing = await store.findForPeriod({ userId: input.userId, periodKey });
  if (existing) {
    return {
      created: false,
      deduped: true,
      score: existing.score,
      band: npsBand(existing.score),
      periodKey,
      conversationId,
    };
  }

  // 插入与去重的竞态由唯一键兜底：并发两笔都查不到旧行时，第二笔 insert 会抛，
  // 调用方把它当作 deduped 处理（见下方 route）。
  await store.insert({
    id: input.id,
    userId: input.userId,
    conversationId,
    score: input.score,
    periodKey,
    createdAt: now,
  });

  return {
    created: true,
    deduped: false,
    score: input.score,
    band: npsBand(input.score),
    periodKey,
    conversationId,
  };
}
