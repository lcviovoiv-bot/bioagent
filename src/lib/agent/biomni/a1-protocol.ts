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
 * gives up after two consecutive errors). This module is pure so the loop and
 * the UI can share the exact same interpretation.
 */

export type A1Action =
  | { kind: "execute"; think: string; code: string; raw: string }
  | { kind: "solution"; think: string; answer: string; raw: string }
  | { kind: "think_only"; think: string; raw: string }
  | { kind: "invalid"; reason: "no_tags" | "empty_execute" | "empty_solution"; raw: string };

const THINK = /<think>([\s\S]*?)<\/think>/i;
const EXECUTE = /<execute>([\s\S]*?)<\/execute>/i;
const SOLUTION = /<solution>([\s\S]*?)<\/solution>/i;

/** Upstream closes an unclosed tag before parsing, so a truncated stream still
 *  produces an actionable block instead of a generic parse failure. */
export function closeIncompleteA1Tags(raw: string): string {
  let text = raw;
  if (/<execute>/i.test(text) && !/<\/execute>/i.test(text)) text += "</execute>";
  if (/<solution>/i.test(text) && !/<\/solution>/i.test(text)) text += "</solution>";
  if (/<think>/i.test(text) && !/<\/think>/i.test(text)) text += "</think>";
  return text;
}

/** Parse one assistant response exactly the way the A1 graph does. */
export function parseA1Response(raw: string): A1Action {
  const text = closeIncompleteA1Tags(raw);
  const thinkMatch = text.match(THINK);
  const think = (thinkMatch?.[1] ?? "").trim();
  // Only action tags OUTSIDE the think block count. Models often echo the
  // researcher's instruction ("answer inside <solution>") inside their own
  // thinking; treating that as an action truncates the answer.
  const rest = thinkMatch ? text.replace(THINK, "") : text;
  const execute = rest.match(EXECUTE)?.[1];
  const solution = rest.match(SOLUTION)?.[1];

  // Solution wins, matching upstream's order (answer -> execute -> think).
  if (solution !== undefined) {
    const answer = solution.trim();
    if (!answer) return { kind: "invalid", reason: "empty_solution", raw };
    return { kind: "solution", think, answer, raw };
  }
  if (execute !== undefined) {
    const code = execute.trim();
    if (!code) return { kind: "invalid", reason: "empty_execute", raw };
    return { kind: "execute", think, code, raw };
  }
  if (think) return { kind: "think_only", think, raw };
  return { kind: "invalid", reason: "no_tags", raw };
}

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
