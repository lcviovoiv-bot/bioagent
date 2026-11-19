import type { A1Completer, A1Event } from "./a1-loop";

/**
 * Guard against DeepSeek's native tool-call dialect leaking into the A1 text
 * protocol.
 *
 * A1 is a pure text protocol: every response must be `<think>` plus exactly one
 * `<execute>` / `<solution>` tag (`a1-protocol.ts`). It never declares provider
 * tools, so a structured `tool_calls` array can never arrive. DeepSeek-V3.2 and
 * later emit native tool calls as `<｜｜DSML｜｜ ...>` blocks (DSML = DeepSeek
 * Markup Language; `｜` is the full-width vertical bar U+FF5C, a tokenizer
 * reserved token). V4.1 requires a space between the separator and the tag name
 * and V4 does not, so `<｜｜DSML｜｜ tool_calls>` and `<｜｜DSML｜｜tool_calls>`
 * are both valid spellings of the same block.
 *
 * When the serving layer does not translate those tokens, the block arrives as
 * ordinary `content`. `parseA1Response()` then sees a `<think>` block with no
 * A1 action tag and reports `think_only`, which the loop treats as "keep
 * thinking" and feeds back to the model unchanged — the model believes it
 * called `execute` and waits for an observation that never comes.
 *
 * This module is transport glue, deliberately outside the protocol parser and
 * the A1 loop: it never parses DSML arguments, never executes anything from the
 * block, and never rewrites one protocol into another. It recognises the wrong
 * protocol, asks for one targeted correction, and then fails closed with a
 * typed error so the turn cannot spin silently.
 */

/**
 * Narrow match: the full-width DSML token immediately followed by a DSML tag
 * name. A plain `|` or a document that merely mentions "tool_calls" does not
 * match, so ordinary code and prose are never misclassified.
 */
export const A1_NATIVE_TOOL_CALL_TEXT = /<｜｜DSML｜｜\s*(?:(?:tool_)?calls|invoke\b|parameter\b)/i;

/** Stable error code surfaced in logs, the trace and the user-facing reply. */
export const A1_NATIVE_TOOL_CALL_CODE = "a1_native_tool_call_text";

/** The exact correction appended after a leaked native tool-call block. */
export const A1_NATIVE_TOOL_CALL_CORRECTION =
  "禁止使用原生工具调用语法（<｜｜DSML｜｜...）。平台只识别 <think> 加恰好一个 <execute> 或 <solution> XML 标签；" +
  "需要运行代码时，把代码放进 <execute>...</execute>，不要输出任何工具调用标记。";

export const A1_NATIVE_TOOL_CALL_MESSAGE: Readonly<Record<"zh" | "en", string>> = {
  zh: "模型返回了平台无法识别的原生工具调用格式（DSML），本轮结果不可信。已停止本轮，请重新发送这条请求。",
  en: "The model returned a native tool-call format (DSML) that this platform cannot dispatch, so nothing reliable ran. The turn was stopped instead of retried blindly; please send the request again.",
};

/** True when the text contains a DeepSeek DSML tool-call block. */
export function hasA1NativeToolCallText(text: string | null | undefined): boolean {
  return typeof text === "string" && A1_NATIVE_TOOL_CALL_TEXT.test(text);
}

/** The model chose the native tool-call protocol twice; the turn must stop. */
export class A1NativeToolCallError extends Error {
  readonly code = A1_NATIVE_TOOL_CALL_CODE;

  constructor() {
    super(A1_NATIVE_TOOL_CALL_CODE);
    this.name = "A1NativeToolCallError";
  }
}

/**
 * Wrap the A1 completer with one targeted correction.
 *
 * The loop's own correction (`A1_PARSE_CORRECTION`) only fires for `invalid`
 * responses; a leaked DSML block with a `<think>` header is `think_only`, so
 * that path never runs. Re-asking here keeps the retry next to the transport
 * (where the provider format is known) and leaves `a1-protocol.ts` and
 * `a1-loop.ts` byte-for-byte as they are.
 */
export function guardA1NativeToolCalls(complete: A1Completer): A1Completer {
  return async (messages, onDelta, signal) => {
    const first = await complete(messages, onDelta, signal);
    if (!hasA1NativeToolCallText(first.text)) return first;
    const corrected = await complete(
      [...messages,
        { role: "assistant", content: first.text },
        { role: "user", content: A1_NATIVE_TOOL_CALL_CORRECTION }],
      onDelta,
      signal,
    );
    if (!hasA1NativeToolCallText(corrected.text)) {
      return { text: corrected.text, totalTokens: first.totalTokens + corrected.totalTokens };
    }
    throw new A1NativeToolCallError();
  };
}

/**
 * Detect a leak anywhere the turn's text can hide it.
 *
 * `reply` covers the kernel transport, whose parser lives in upstream `a1.py`
 * and never reaches this module's completer guard; `events` covers a loop turn
 * whose corrections were exhausted elsewhere. Solution and parse_error text are
 * included because the model may repeat the block inside its final answer.
 */
export function a1NativeToolCallLeak(input: {
  reply?: string | null;
  events?: readonly A1Event[];
}): boolean {
  if (hasA1NativeToolCallText(input.reply)) return true;
  for (const event of input.events ?? []) {
    if (event.type === "execute" || event.type === "observation") continue;
    if (hasA1NativeToolCallText(event.text)) return true;
  }
  return false;
}
