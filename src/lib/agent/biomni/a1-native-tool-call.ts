import { parseA1Response } from "./a1-protocol";
import type { A1Completer, A1Completion, A1Event, A1Message } from "./a1-loop";

/**
 * Translate DeepSeek's native tool-call dialect into the A1 text protocol.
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
 * Strategy: translate what is safely translatable, fail closed on everything
 * else.
 *
 *   - A block with exactly one `invoke` whose name is whitelisted (`execute`,
 *     `solution`/`final`/`answer`) and exactly one string parameter whose name
 *     is whitelisted for that action becomes `<think>…</think><execute>…`
 *     (or `<solution>…`). The result is handed back to the normal
 *     `parseA1Response` path, so execution, artifacts and settlement are the
 *     existing ones.
 *   - Anything else — unknown invoke, multiple invokes, a non-string parameter,
 *     a parameter that could close the surrounding tag — keeps the old
 *     behaviour: one targeted correction, then `A1NativeToolCallError`.
 *
 * This does not widen the security boundary. The translated payload is code
 * the model proposed, exactly like code inside `<execute>`: it still runs
 * through the existing sandbox, approval and capability rules. The whitelist
 * only decides which provider envelope may enter that path; it never decides
 * that something runs.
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

/** Invoke names that map onto `<execute>`. */
const EXECUTE_INVOKES: ReadonlySet<string> = new Set(["execute"]);
/** Invoke names that map onto `<solution>`. */
const SOLUTION_INVOKES: ReadonlySet<string> = new Set(["solution", "final", "answer"]);
/** Parameter names accepted as the code / answer body of each action. */
const EXECUTE_PARAMETERS: ReadonlySet<string> = new Set(["content", "code", "command"]);
const SOLUTION_PARAMETERS: ReadonlySet<string> = new Set(["content", "answer", "text"]);

const DSML_INVOKE = /<｜｜DSML｜｜\s*invoke\b([^>]*)>/gi;
const DSML_PARAMETER = /<｜｜DSML｜｜\s*parameter\b([^>]*)>([\s\S]*?)<\/｜｜DSML｜｜\s*parameter>/gi;
/** Text that would break out of the tag we are about to wrap the payload in. */
const PROTOCOL_INJECTION = /<\/?(?:think|execute|solution)>|<｜｜DSML｜｜/i;

function attribute(attrs: string, name: string): string | null {
  const match = attrs.match(
    new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i"),
  );
  return match ? (match[1] ?? match[2] ?? match[3] ?? "") : null;
}

/** True when the text contains a DeepSeek DSML tool-call block. */
export function hasA1NativeToolCallText(text: string | null | undefined): boolean {
  return typeof text === "string" && A1_NATIVE_TOOL_CALL_TEXT.test(text);
}

/**
 * Rewrite one leaked DSML block as A1 protocol text, or return null when the
 * block is outside the whitelist (and must therefore fail closed).
 *
 * Only the shape the model actually emits is accepted: one `invoke`, one
 * string parameter. The payload is copied byte-for-byte, so executor language
 * markers such as `#!BASH` / `#!CLI` on the first line survive unchanged.
 */
export function translateA1NativeToolCallText(raw: string): string | null {
  if (!hasA1NativeToolCallText(raw)) return null;

  const invokes = [...raw.matchAll(DSML_INVOKE)];
  if (invokes.length !== 1) return null;
  const invokeName = (attribute(invokes[0][1], "name") ?? "").toLowerCase();
  const action = EXECUTE_INVOKES.has(invokeName) ? "execute"
    : SOLUTION_INVOKES.has(invokeName) ? "solution"
      : null;
  if (!action) return null;

  const parameters = [...raw.matchAll(DSML_PARAMETER)];
  if (parameters.length !== 1) return null;
  const [, parameterAttrs, payload] = parameters[0];
  const parameterName = (attribute(parameterAttrs, "name") ?? "").toLowerCase();
  const allowed = action === "execute" ? EXECUTE_PARAMETERS : SOLUTION_PARAMETERS;
  if (!allowed.has(parameterName)) return null;
  // A structured (non-string) parameter is not code: refuse instead of
  // stringifying an object into an executor.
  if ((attribute(parameterAttrs, "string") ?? "").toLowerCase() !== "true") return null;
  if (!payload.trim()) return null;
  // The payload is model-proposed code; it must not be able to close the tag
  // we wrap it in and smuggle a second action past the parser.
  if (PROTOCOL_INJECTION.test(payload)) return null;

  const think = raw.match(/<think>([\s\S]*?)<\/think>/i)?.[1]?.trim() ?? "";
  return `<think>${think}</think><${action}>${payload}</${action}>`;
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
 * Hold back a short tail of the stream so a DSML marker split across chunks is
 * never shown as ordinary thinking text. Once the marker is recognised the
 * rest of the stream is dropped; the translated text is what the loop and the
 * model see, and the live transcript never contains the untranslatable block.
 */
const DSML_STREAM_HOLD_BACK = 64;

function createNativeToolCallStream(onDelta: (text: string) => void) {
  let pending = "";
  let sealed = false;
  return {
    push(chunk: string) {
      if (sealed || !chunk) return;
      pending += chunk;
      const start = pending.search(A1_NATIVE_TOOL_CALL_TEXT);
      if (start >= 0) {
        if (start > 0) onDelta(pending.slice(0, start));
        pending = "";
        sealed = true;
        return;
      }
      if (pending.length > DSML_STREAM_HOLD_BACK) {
        const cut = pending.length - DSML_STREAM_HOLD_BACK;
        onDelta(pending.slice(0, cut));
        pending = pending.slice(cut);
      }
    },
    flush() {
      if (!sealed && pending) onDelta(pending);
      pending = "";
    },
  };
}

async function completeWithStreamFilter(
  complete: A1Completer,
  messages: A1Message[],
  onDelta: (text: string) => void,
  signal?: AbortSignal,
): Promise<A1Completion> {
  const stream = createNativeToolCallStream(onDelta);
  const result = await complete(messages, stream.push, signal);
  stream.flush();
  return result;
}

/**
 * Wrap the A1 completer: translate a leaked DSML block when it is whitelisted,
 * otherwise keep the one targeted correction and fail closed.
 *
 * Translation comes first because the model genuinely called `execute`; asking
 * it to repeat only burns a round and, in the observed trace, made it conclude
 * its output was invisible. The correction stays as the backstop for a block
 * outside the whitelist.
 *
 * The loop's own correction (`A1_PARSE_CORRECTION`) only fires for `invalid`
 * responses; a leaked DSML block with a `<think>` header is `think_only`, so
 * that path never runs. Re-asking here keeps the retry next to the transport
 * (where the provider format is known) and leaves `a1-protocol.ts` and
 * `a1-loop.ts` byte-for-byte as they are.
 */
export function guardA1NativeToolCalls(complete: A1Completer): A1Completer {
  return async (messages, onDelta, signal) => {
    const first = await completeWithStreamFilter(complete, messages, onDelta, signal);
    if (!hasA1NativeToolCallText(first.text)) return first;
    // A response that already carries a real action tag is valid protocol;
    // never rewrite it because a `<think>` happened to mention DSML.
    const parsed = parseA1Response(first.text);
    if (parsed.kind === "execute" || parsed.kind === "solution") return first;

    const translated = translateA1NativeToolCallText(first.text);
    if (translated) return { text: translated, totalTokens: first.totalTokens };

    const corrected = await completeWithStreamFilter(
      complete,
      [...messages,
        { role: "assistant", content: first.text },
        { role: "user", content: A1_NATIVE_TOOL_CALL_CORRECTION }],
      onDelta,
      signal,
    );
    if (!hasA1NativeToolCallText(corrected.text)) {
      return { text: corrected.text, totalTokens: first.totalTokens + corrected.totalTokens };
    }
    const retried = translateA1NativeToolCallText(corrected.text);
    if (retried) {
      return { text: retried, totalTokens: first.totalTokens + corrected.totalTokens };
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
 * Loop turns translate and filter before events are emitted, so a translated
 * block never trips this check.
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
