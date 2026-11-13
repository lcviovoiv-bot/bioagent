/** Product brand strings for 智生云算 / BioAgent. */

export const PRODUCT_NAME_ZH = "智生云算";
export const PRODUCT_NAME_EN = "BioAgent";

/**
 * Public contact address: sales, support and the footer's "Email" link all go
 * here. One constant so a change of mailbox cannot leave a stale copy in a page.
 */
export const SUPPORT_MAILTO = "mailto:bioagent@mail.grokbot.com";

/**
 * Positioning line with the brand name left out — for surfaces that already
 * show 智生云算 (e.g. the login card headline), so the name never doubles up.
 */
export const TAGLINE_ZH = "AI 智能体驱动的生信分析平台";

/**
 * Product slogan (ZH) — brand name + positioning, rendered as the app title.
 * Derived so the two can never drift apart.
 */
export const SLOGAN_ZH = `${PRODUCT_NAME_ZH}：${TAGLINE_ZH}`;

/** Product slogan (EN). */
export const SLOGAN_EN = "BioAgent: AI-Driven Bioinformatics Agent Platform";

/**
 * Canonical self-introduction. Used by the empty-chat greeting, the offline
 * fallback reply and the model prompts, so every surface introduces the agent
 * with the same sentence.
 */
export const AGENT_SELF_INTRO =
  "您好！我是BioAgent—智生，您的虚拟研究协作者——专为推理、计算和迭代而设计。";
