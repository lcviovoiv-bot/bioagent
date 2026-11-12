/**
 * Clarification intake under the Biomni gate.
 *
 * Upstream Biomni Lab emits `clarification_questions` on analysis turns and
 * waits for a Submit response before continuing. BioAgent mirrors that with
 * `ask_clarification` cards. WP2-5 briefly disabled new submissions under the
 * biomni gate on the incorrect premise that Biomni has no questionnaire; that
 * is reversed — clarification stays available in every gate mode.
 *
 * Plan-card approval remains a separate concern from clarification intake.
 */
export const CLARIFICATION_DISABLED_CODE = "clarification_disabled_in_biomni_mode";

export const CLARIFICATION_DISABLED_MESSAGE =
  "当前会话运行在 Biomni 直接执行模式，不再提供澄清提问。请直接在消息中补充数据、分组或分析目标；历史澄清记录仍可查看。";

/** True when a new clarification submission must be refused. Always false. */
export function clarificationDisabled(_env: NodeJS.ProcessEnv = process.env): boolean {
  return false;
}
