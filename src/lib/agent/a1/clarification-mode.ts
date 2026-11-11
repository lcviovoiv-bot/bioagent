import { a1GateMode } from "./gate-mode";

/**
 * WP2-5: under the Biomni gate the conversation is the only input surface.
 * Upstream Biomni has no clarification questionnaire and no plan approval, so a
 * new turn never offers one. Existing clarification rows stay readable as
 * history; only new submissions are refused.
 *
 * The refusal carries an explicit machine code so a client (or an operator
 * reading logs) can tell "this mode has no clarification" apart from the
 * lifecycle errors (`clarification_superseded`, `clarification_conflict`, …).
 */
export const CLARIFICATION_DISABLED_CODE = "clarification_disabled_in_biomni_mode";

export const CLARIFICATION_DISABLED_MESSAGE =
  "当前会话运行在 Biomni 直接执行模式，不再提供澄清提问。请直接在消息中补充数据、分组或分析目标；历史澄清记录仍可查看。";

/** True when a new clarification submission must be refused. */
export function clarificationDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return a1GateMode(env) === "biomni";
}
