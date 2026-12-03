/**
 * Biomni A1 XML protocol.
 *
 * Upstream `a1.py` does not use native function calling. Each model response
 * must contain a visible `<think>` block followed by exactly one action:
 *
 *   <think>...</think><execute>...</execute>
 *   <think>...</think><solution>...</solution>
 *
 * A response with only `<think>` is a "continue thinking" turn; a response with
 * no recognised tag is a parse error that gets one corrective prompt (upstream
 * gives up after two consecutive errors). A response with several top-level
 * action blocks is a protocol conflict: nothing runs and nothing is an answer.
 * This module is pure so the loop and the UI can share the exact same
 * interpretation.
 */

export type A1ActionTag = "execute" | "solution";

export type A1Action =
  | { kind: "execute"; think: string; code: string; raw: string }
  | { kind: "solution"; think: string; answer: string; raw: string }
  | { kind: "think_only"; think: string; raw: string }
  | { kind: "conflict"; actions: A1ActionTag[]; think: string; raw: string }
  | { kind: "invalid"; reason: "no_tags" | "empty_execute" | "empty_solution"; raw: string };

const THINK = /<think>([\s\S]*?)<\/think>/i;
const EXECUTE = /<execute>([\s\S]*?)<\/execute>/i;
const SOLUTION = /<solution>([\s\S]*?)<\/solution>/i;

/** Closed `think|execute|solution` pairs at the top level of the response. */
const TOP_LEVEL_TAG = /<(think|execute|solution)>([\s\S]*?)<\/\1>/gi;
/** Action tags left open outside every closed top-level block. */
const ACTION_OPEN_TAG = /<(execute|solution)>/gi;

type NormalizedA1Response = { text: string; actions: A1ActionTag[]; hasThink: boolean };

/**
 * Normalize a truncated response and list its top-level action tags.
 *
 * A tag only closes when exactly one action tag is open and no action block
 * closed: appending `</execute>` because the word appeared inside a `<think>`,
 * a `<solution>` or prose would invent a second action that the model never
 * wrote. Ambiguous responses are left untouched so the caller can ask for a
 * correction instead of executing a guess.
 */
function normalizeA1Response(raw: string): NormalizedA1Response {
  const matches = [...raw.matchAll(TOP_LEVEL_TAG)];
  const closedActions: A1ActionTag[] = [];
  let hasThink = false;
  let outside = "";
  let lastEnd = 0;
  for (const match of matches) {
    const index = match.index ?? 0;
    outside += raw.slice(lastEnd, index);
    lastEnd = index + match[0].length;
    const tag = (match[1] ?? "").toLowerCase();
    if (tag === "think") hasThink = true;
    else closedActions.push(tag as A1ActionTag);
  }
  outside += raw.slice(lastEnd);

  const unclosedActions = [...outside.matchAll(ACTION_OPEN_TAG)]
    .map((match) => (match[1] ?? "").toLowerCase() as A1ActionTag);

  if (!closedActions.length && unclosedActions.length === 1) {
    const tag = unclosedActions[0];
    return { text: `${raw}</${tag}>`, actions: [tag], hasThink };
  }
  if (!closedActions.length && !unclosedActions.length && !hasThink) {
    if (/<think>/i.test(outside) && !/<\/think>/i.test(outside)) {
      return { text: `${raw}</think>`, actions: [], hasThink: true };
    }
  }
  return { text: raw, actions: [...closedActions, ...unclosedActions], hasThink };
}

/** Upstream closes an unclosed tag before parsing, so a truncated stream still
 *  produces an actionable block instead of a generic parse failure. Only the
 *  unambiguous single-unclosed-action case is completed. */
export function closeIncompleteA1Tags(raw: string): string {
  return normalizeA1Response(raw).text;
}

/** Parse one assistant response exactly the way the A1 graph does. */
export function parseA1Response(raw: string): A1Action {
  const normalized = normalizeA1Response(raw);
  const text = normalized.text;
  const thinkMatch = text.match(THINK);
  const think = (thinkMatch?.[1] ?? "").trim();

  // Two or more top-level actions in one response: nothing is executable and
  // nothing is an answer. Reporting a conflict (instead of picking the
  // solution) is what keeps a response that claims completion from silencing
  // the code it never ran.
  if (normalized.actions.length > 1) {
    return { kind: "conflict", actions: normalized.actions, think, raw };
  }

  const rest = thinkMatch ? text.replace(THINK, "") : text;
  const execute = rest.match(EXECUTE)?.[1];
  const solution = rest.match(SOLUTION)?.[1];

  // Same decision upstream makes with `answer_match = actions == ["solution"]`
  // and `execute_match = actions == ["execute"]`: the tag list alone picks the
  // action. The body is extracted only because our result type carries it
  // instead of handing the whole message to the executor.
  const answerMatch = normalized.actions.length === 1 && normalized.actions[0] === "solution";
  const executeMatch = normalized.actions.length === 1 && normalized.actions[0] === "execute";
  if (answerMatch) {
    const answer = (solution ?? "").trim();
    if (!answer) return { kind: "invalid", reason: "empty_solution", raw };
    return { kind: "solution", think, answer, raw };
  }
  if (executeMatch) {
    const code = (execute ?? "").trim();
    if (!code) return { kind: "invalid", reason: "empty_execute", raw };
    return { kind: "execute", think, code, raw };
  }
  // Upstream's `elif has_think: next_step = "generate"`.
  if (normalized.hasThink) return { kind: "think_only", think, raw };
  return { kind: "invalid", reason: "no_tags", raw };
}

/** The exact human correction appended after a response with several actions. */
export const A1_PROTOCOL_CONFLICT_CORRECTION =
  "Protocol conflict: your last response contains multiple action blocks. " +
  "No code from that response was executed. Return exactly one <execute> " +
  "block or one <solution> block, not both. " +
  "Do not report unexecuted code as completed.";

/** The exact human correction upstream appends after a malformed response. */
export const A1_PARSE_CORRECTION =
  "Each response must include thinking process followed by either <execute> or <solution> tag. " +
  "But there are no tags in the current response. Please follow the instruction, fix and regenerate the response again.";

/** A compact observation envelope, mirroring upstream's truncation rule. */
export function formatObservation(input: {
  ok: boolean;
  runtime: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  plots?: string[];
}): string {
  const parts = [
    `<observation runtime="${input.runtime}" ok="${input.ok}" exit="${input.exitCode ?? "null"}" timed_out="${input.timedOut}">`,
  ];
  if (input.stdout) parts.push(input.stdout);
  if (input.stderr) parts.push(`[stderr]\n${input.stderr}`);
  if (input.plots?.length) parts.push(`[plots]\n${input.plots.join("\n")}`);
  if (!input.ok && !input.stderr) parts.push(`[exec] failed with exit ${input.exitCode ?? "unknown"}`);
  parts.push("</observation>");
  const text = parts.join("\n");
  return text.length > 100_000 ? `${text.slice(0, 100_000)}\n…[truncated]` : text;
}
