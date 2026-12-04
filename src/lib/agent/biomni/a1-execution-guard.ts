/**
 * Port of upstream `biomni/agent/execution_guard.py` (Biomni 0.0.8).
 *
 * Upstream keeps this state in `AgentState.execution_failure` and applies it in
 * the `execute` node: before running anything it asks whether this exact code
 * already produced this exact failure twice, and after running it records the
 * new signature. The point is to stop a model that keeps re-emitting the same
 * broken cell: the third identical attempt is answered from the guard instead
 * of paying for another execution.
 *
 * This file is a transliteration, not a redesign. The signatures are the same
 * sha256-over-normalized-text, the threshold is the same two consecutive
 * identical failures, and the messages are the upstream strings verbatim, so a
 * behavioural parity test can compare the two implementations line by line.
 *
 * One deliberate difference is documented at the call site rather than here:
 * upstream's runners wrap every exception as `"Error: ..."`, while this
 * platform's executor returns structured stdout/stderr. `guardResultText()`
 * rebuilds the upstream shape before hashing.
 */
import { createHash } from "node:crypto";

/** Upstream `MAX_IDENTICAL_FAILURES`. The third identical attempt is blocked. */
export const MAX_IDENTICAL_FAILURES = 2;

/** Upstream `ExecutionFailureState` (snake_case kept so the two read alike). */
export type ExecutionFailureState = {
  code_signature: string;
  result_signature: string;
  count: number;
};

/** Normalize platform line endings and trailing whitespace before hashing. */
function normalizeForSignature(value: string): string {
  const normalized = value.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  return normalized
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n");
}

function signature(value: string): string {
  return createHash("sha256").update(normalizeForSignature(value), "utf-8").digest("hex");
}

/**
 * Upstream `is_execution_failure`: the result's leading token decides.
 *
 * This intentionally keeps upstream's false positives — a successful cell whose
 * first printed word is "error" counts as a failure there too. Tightening it
 * here would break parity for no safety gain: the guard only ever skips an
 * execution whose output is already identical to the previous one.
 */
export function isExecutionFailure(result: string): boolean {
  const normalized = result.replace(/^\s+/, "").toLowerCase();
  return (
    normalized.startsWith("error") ||
    normalized.startsWith("timeout") ||
    normalized.startsWith("traceback")
  );
}

/**
 * Upstream `record_execution_result`: reset on success, increment only when
 * both the code and the failure text are unchanged.
 */
export function recordExecutionResult(
  previous: ExecutionFailureState | null | undefined,
  code: string,
  result: string,
): ExecutionFailureState | null {
  if (!isExecutionFailure(result)) return null;

  const codeSignature = signature(code);
  const resultSignature = signature(result);
  let count = 1;

  if (
    previous &&
    previous.code_signature === codeSignature &&
    previous.result_signature === resultSignature
  ) {
    count = previous.count + 1;
  }

  return { code_signature: codeSignature, result_signature: resultSignature, count };
}

/** Upstream `should_block_execution`: same code, already failed twice. */
export function shouldBlockExecution(
  previous: ExecutionFailureState | null | undefined,
  code: string,
  maxIdenticalFailures: number = MAX_IDENTICAL_FAILURES,
): boolean {
  if (!previous || previous.count < maxIdenticalFailures) return false;
  return previous.code_signature === signature(code);
}

/** Upstream `repeated_failure_guidance`, appended after the observation. */
export function repeatedFailureGuidance(count: number): string {
  return (
    `Loop guard: The same code produced the same execution failure ${count} consecutive times. ` +
    "Do not repeat the same code. Diagnose the failure and use a different approach."
  );
}

/** Upstream `blocked_execution_message`, returned instead of executing. */
export function blockedExecutionMessage(): string {
  return (
    "Loop guard: Execution skipped because this code already produced the same failure " +
    `${MAX_IDENTICAL_FAILURES} consecutive times. Change the code or choose a different strategy.`
  );
}
