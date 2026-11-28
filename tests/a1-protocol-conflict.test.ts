import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runBiomniA1, type A1Completion, type A1ExecOutcome, type A1Message } from "../src/lib/agent/biomni/a1-loop";
import { A1_PROTOCOL_CONFLICT_CORRECTION, parseA1Response } from "../src/lib/agent/biomni/a1-protocol";

function completer(script: string[]) {
  let i = 0;
  const calls: A1Message[][] = [];
  const fn = async (messages: A1Message[], onDelta: (text: string) => void): Promise<A1Completion> => {
    calls.push(messages.map((m) => ({ ...m })));
    const text = script[Math.min(i, script.length - 1)];
    i += 1;
    onDelta(text);
    return { text, totalTokens: 1 };
  };
  return { fn, calls, count: () => i };
}

function executor(result: Partial<A1ExecOutcome> = {}) {
  const codes: string[] = [];
  return {
    codes,
    execute: async (code: string): Promise<A1ExecOutcome> => {
      codes.push(code);
      return { ok: true, runtime: "python", stdout: "", stderr: "", exitCode: 0, timedOut: false, ...result };
    },
  };
}

const EXECUTE = "<think>run it</think><execute>print('ok')</execute>";
const SOLUTION = "<think>done</think><solution>done</solution>";
const CONFLICT = "<think>finish</think><execute>print('ok')</execute><solution>done</solution>";

describe("A1 action-block conflicts", () => {
  it("reports every top-level action instead of picking the solution", () => {
    const action = parseA1Response(CONFLICT);
    assert.equal(action.kind, "conflict");
    if (action.kind === "conflict") {
      assert.deepEqual(action.actions, ["execute", "solution"]);
      assert.equal(action.think, "finish");
      assert.equal(action.raw, CONFLICT);
    }
    const reversed = parseA1Response("<solution>done</solution><execute>print('ok')</execute>");
    assert.equal(reversed.kind, "conflict");
  });

  it("treats several execute blocks as a conflict too", () => {
    const action = parseA1Response("<execute>print(1)</execute><execute>print(2)</execute>");
    assert.equal(action.kind, "conflict");
    if (action.kind === "conflict") assert.deepEqual(action.actions, ["execute", "execute"]);
  });

  it("keeps single actions unchanged, including a truncated one", () => {
    const exec = parseA1Response("<think>run</think><execute>print(1)");
    assert.equal(exec.kind, "execute");
    if (exec.kind === "execute") assert.equal(exec.code, "print(1)");

    const sol = parseA1Response("<think>done</think><solution>answer");
    assert.equal(sol.kind, "solution");
    if (sol.kind === "solution") assert.equal(sol.answer, "answer");
  });

  it("does not invent a conflict when one action block mentions the other tag", () => {
    const literal = parseA1Response("<solution>Wrap code in the <execute> tag to run it.</solution>");
    assert.equal(literal.kind, "solution");

    const nested = parseA1Response("<solution>Example: <execute>print(1)</execute></solution>");
    assert.equal(nested.kind, "solution");

    const echoed = parseA1Response(
      "<think>I could use <execute> or <solution> here.</think><solution>42</solution>",
    );
    assert.equal(echoed.kind, "solution");
    if (echoed.kind === "solution") assert.equal(echoed.answer, "42");

    const thinkOnly = parseA1Response("<think>I could use <execute> or <solution> here.</think>");
    assert.equal(thinkOnly.kind, "think_only");
  });

  it("does not close an ambiguous unclosed tag", () => {
    const both = parseA1Response("<execute>print(1)\n<solution>done");
    assert.equal(both.kind, "conflict");
    const closedPlusOpen = parseA1Response("<execute>print(1)</execute>\n<solution>done");
    assert.equal(closedPlusOpen.kind, "conflict");
  });

  it("never executes code from a conflicting response", async () => {
    const c = completer([CONFLICT.replace("done", "claimed"), EXECUTE, SOLUTION]);
    const e = executor();
    const seen: string[] = [];
    const result = await runBiomniA1({
      query: "q",
      complete: c.fn,
      executor: e,
      onEvent: (ev) => seen.push(ev.type === "parse_error" ? `${ev.type}:${ev.text}` : ev.type),
    });

    assert.equal(result.answer, "done");
    assert.equal(result.rounds, 3);
    assert.deepEqual(e.codes, ["print('ok')"]);
    assert.equal(c.calls[1].at(-1)!.content, A1_PROTOCOL_CONFLICT_CORRECTION);
    assert.match(A1_PROTOCOL_CONFLICT_CORRECTION, /No code from that response was executed/);
    assert.deepEqual(seen, ["thinking", "parse_error:protocol_conflict", "thinking", "execute", "observation", "thinking", "solution"]);
  });

  it("never executes any of several execute blocks", async () => {
    const c = completer(["<execute>print(1)</execute><execute>print(2)</execute>", SOLUTION]);
    const e = executor();
    const result = await runBiomniA1({ query: "q", complete: c.fn, executor: e });

    assert.deepEqual(e.codes, []);
    assert.equal(result.answer, "done");
    assert.equal(c.calls[1].at(-1)!.content, A1_PROTOCOL_CONFLICT_CORRECTION);
  });

  it("recovers when the model answers correctly after two corrections", async () => {
    const c = completer([CONFLICT, CONFLICT, EXECUTE, SOLUTION]);
    const e = executor();
    const result = await runBiomniA1({ query: "q", complete: c.fn, executor: e });

    assert.equal(result.error, undefined);
    assert.equal(result.answer, "done");
    assert.equal(result.rounds, 4);
    assert.deepEqual(e.codes, ["print('ok')"]);
  });

  it("stops with a diagnosable error once the correction budget is spent", async () => {
    const c = completer([CONFLICT, CONFLICT, CONFLICT]);
    const e = executor();
    const result = await runBiomniA1({ query: "q", complete: c.fn, executor: e });

    assert.equal(result.error, "a1_protocol_conflict:multiple_actions");
    assert.match(result.answer, /conflicting action blocks after two correction requests/i);
    assert.equal(c.count(), 3);
    assert.deepEqual(e.codes, []);
    const conflicts = result.events.filter((ev) => ev.type === "parse_error" && ev.text === "protocol_conflict");
    assert.equal(conflicts.length, 3);
  });

  it("still executes a single truncated execute block", async () => {
    const c = completer(["<think>run</think><execute>print('ok')", SOLUTION]);
    const e = executor();
    const result = await runBiomniA1({ query: "q", complete: c.fn, executor: e });

    assert.deepEqual(e.codes, ["print('ok')"]);
    assert.equal(result.answer, "done");
  });

  it("lets a think-only response that echoes tags continue thinking", async () => {
    const c = completer(["<think>I will pick <execute> or <solution>.</think>", SOLUTION]);
    const e = executor();
    const result = await runBiomniA1({ query: "q", complete: c.fn, executor: e });

    assert.deepEqual(e.codes, []);
    assert.equal(result.answer, "done");
    assert.equal(result.rounds, 2);
    assert.equal(result.events.some((ev) => ev.type === "parse_error"), false);
  });
});
