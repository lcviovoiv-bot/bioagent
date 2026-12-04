import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  runBiomniA1,
  type A1Completion,
  type A1ExecOutcome,
  type A1Message,
} from "../src/lib/agent/biomni/a1-loop";
import {
  MAX_IDENTICAL_FAILURES,
  isExecutionFailure,
  recordExecutionResult,
  shouldBlockExecution,
} from "../src/lib/agent/biomni/a1-execution-guard";

const FAIL_CODE =
  "from biomni.tool.genomics import predict_esm_effect\nprint(predict_esm_effect('X'))";
const FAIL_STDERR = "ModuleNotFoundError: No module named 'esm'";

function completer(script: string[]) {
  let i = 0;
  const fn = async (_messages: A1Message[], onDelta: (text: string) => void): Promise<A1Completion> => {
    const text = script[Math.min(i, script.length - 1)];
    i += 1;
    onDelta(text);
    return { text, totalTokens: 1 };
  };
  return { fn, count: () => i };
}

/** Executor that replays one outcome per call, repeating the last. */
function executor(outcomes: Partial<A1ExecOutcome>[]) {
  const codes: string[] = [];
  return {
    codes,
    execute: async (code: string): Promise<A1ExecOutcome> => {
      codes.push(code);
      const outcome = outcomes[Math.min(codes.length - 1, outcomes.length - 1)] ?? {};
      return {
        ok: true,
        runtime: "python",
        stdout: "",
        stderr: "",
        exitCode: 0,
        timedOut: false,
        ...outcome,
      };
    },
  };
}

function exec(code: string) {
  return `<think>run</think><execute>${code}</execute>`;
}

const SOLUTION = "<think>done</think><solution>ok</solution>";

function observations(result: Awaited<ReturnType<typeof runBiomniA1>>): string[] {
  return result.events.filter((e) => e.type === "observation").map((e) => (e as { text: string }).text);
}

describe("A1 execution guard (upstream parity)", () => {
  it("skips the third identical code+failure and guides after the second", async () => {
    const script = [exec(FAIL_CODE), exec(FAIL_CODE), exec(FAIL_CODE), SOLUTION];
    const sandbox = executor([{ ok: false, stderr: FAIL_STDERR, exitCode: 1 }]);

    const result = await runBiomniA1({
      query: "predict esm effect",
      complete: completer(script).fn,
      executor: sandbox,
      maxRounds: 10,
    });

    assert.equal(sandbox.codes.length, 2, "third attempt must not reach the executor");
    assert.equal(result.answer, "ok");

    const seen = observations(result);
    assert.equal(seen.length, 3);
    assert.match(seen[1], /Loop guard: The same code produced the same execution failure 2 consecutive times/);
    assert.match(seen[2], /Loop guard: Execution skipped/);
    assert.match(seen[2], /Change the code or choose a different strategy/);
  });

  it("resets the streak after a successful execution", async () => {
    const other = "print(2)";
    const script = [exec(FAIL_CODE), exec(other), exec(FAIL_CODE), SOLUTION];
    const sandbox = executor([{ ok: false, stderr: FAIL_STDERR, exitCode: 1 }, { ok: true, stdout: "2\n" }]);

    const result = await runBiomniA1({
      query: "retry",
      complete: completer(script).fn,
      executor: sandbox,
      maxRounds: 10,
    });

    assert.equal(sandbox.codes.length, 3, "a success clears the failure state");
    assert.equal(result.answer, "ok");
  });

  it("does not block a different code that fails the same way", async () => {
    const third = "print(1/0)";
    const script = [exec(FAIL_CODE), exec(third), exec(FAIL_CODE), SOLUTION];
    const sandbox = executor([{ ok: false, stderr: FAIL_STDERR, exitCode: 1 }]);

    await runBiomniA1({
      query: "different code",
      complete: completer(script).fn,
      executor: sandbox,
      maxRounds: 10,
    });

    assert.equal(sandbox.codes.length, 3, "only an identical code signature is blocked");
  });

  it("treats a timed-out run as a failure", async () => {
    const script = [exec(FAIL_CODE), exec(FAIL_CODE), exec(FAIL_CODE), SOLUTION];
    const sandbox = executor([{ ok: false, timedOut: true, exitCode: null }]);

    await runBiomniA1({
      query: "timeout",
      complete: completer(script).fn,
      executor: sandbox,
      maxRounds: 10,
    });

    assert.equal(sandbox.codes.length, 2);
  });
});

describe("execution guard primitives", () => {
  it("matches upstream's leading-token failure test", () => {
    assert.equal(isExecutionFailure("Error: boom"), true);
    assert.equal(isExecutionFailure("  \nTRACEBACK (most recent call last)"), true);
    assert.equal(isExecutionFailure("timeout after 600s"), true);
    assert.equal(isExecutionFailure("42\n"), false);
  });

  it("normalizes line endings and trailing whitespace before hashing", () => {
    const first = recordExecutionResult(null, "print(1)", "Error: boom\r\n");
    const second = recordExecutionResult(first, "print(1)  ", "Error: boom\n");
    assert.equal(second?.count, 2);
    assert.equal(shouldBlockExecution(second, "print(1)"), true);
    assert.equal(second?.count, MAX_IDENTICAL_FAILURES);
  });

  it("clears state on a successful result", () => {
    const failed = recordExecutionResult(null, "x", "Error: boom");
    assert.equal(recordExecutionResult(failed, "x", "42\n"), null);
  });

  it("does not block below the threshold", () => {
    const once = recordExecutionResult(null, "x", "Error: boom");
    assert.equal(shouldBlockExecution(once, "x"), false);
  });
});
