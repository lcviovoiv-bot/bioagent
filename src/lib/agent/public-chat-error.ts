/**
 * Public error envelope for the chat SSE stream.
 *
 * `error` events are rendered to the browser, so they must never carry raw
 * exception text: provider URLs, database connection strings, host paths and
 * stack frames would reach a user-visible surface that way. Contract-shaped
 * errors (clarification conflicts) keep their shared envelope in the route;
 * anything else collapses to one stable code/message pair and is logged
 * server-side.
 */
export type PublicChatError = {
  code: "chat_turn_failed";
  message: string;
};

export const CHAT_TURN_FAILED_MESSAGE = "对话失败";

/** Map an unexpected turn failure to a stable, non-revealing event payload. */
export function redactChatError(_error: unknown): PublicChatError {
  return { code: "chat_turn_failed", message: CHAT_TURN_FAILED_MESSAGE };
}
