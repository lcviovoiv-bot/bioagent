import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildA1SystemPrompt, runBiomniA1, type A1Completion, type A1ExecOutcome, type A1Message } from "../src/lib/agent/biomni/a1-loop";
import { parseA1Response, closeIncompleteA1Tags } from "../src/lib/agent/biomni/a1-protocol";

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
      return { ok: true, runtime: "python", stdout: "42\n", stderr: "", exitCode: 0, timedOut: false, ...result };
    },
  };
}

describe("Biomni A1 protocol", () => {
  it("parses think + execute + solution and closes incomplete tags", () => {
    const exec = parseA1Response("<think>inspect</think><execute>print(1)</execute>");
    assert.equal(exec.kind, "execute");
    if (exec.kind === "execute") assert.equal(exec.code, "print(1)");
    const sol = parseA1Response("<think>done</think><solution>answer");
    assert.equal(sol.kind, "solution");
    if (sol.kind === "solution") assert.equal(sol.answer, "answer");
    assert.match(closeIncompleteA1Tags("<think>x<execute>y"), /<\/execute>/);
  });

  it("reports malformed responses instead of inventing an action", () => {
    assert.equal(parseA1Response("plain text").kind, "invalid");
    assert.equal(parseA1Response("<think>x</think><execute> </execute>").kind, "invalid");
  });

  it("does not treat action tags echoed inside think as actions", () => {
    const execute = parseA1Response(
      "<think>I will answer inside <solution>later</solution> after running code.</think><execute>print(1)</execute>",
    );
    assert.equal(execute.kind, "execute");
    const thinkOnly = parseA1Response("<think>I will answer inside <solution>later</solution></think>");
    assert.equal(thinkOnly.kind, "think_only");
  });
});

describe("strict A1 prompt", () => {
  it("tells the model that the official Biomni Python tools are importable", () => {
    const prompt = buildA1SystemPrompt({ context: { projectId: "p1" } });
    assert.match(prompt, /biomni\.tool/);
    assert.match(prompt, /<execute>/);
    assert.match(prompt, /<solution>/);
    assert.match(prompt, /p1/);
  });
});

describe("strict A1 loop", () => {
  it("runs execute, feeds the real observation back, then returns the solution", async () => {
    const c = completer([
      "<think>I need the sum.</think><execute>print(40+2)</execute>",
      "<think>The observation is 42.</think><solution>The answer is 42.</solution>",
    ]);
    const e = executor();
    const events: string[] = [];
    const result = await runBiomniA1({
      query: "compute",
      complete: c.fn,
      executor: e,
      onEvent: (ev) => events.push(ev.type),
    });
    assert.equal(result.answer, "The answer is 42.");
    assert.equal(result.rounds, 2);
    assert.deepEqual(e.codes, ["print(40+2)"]);
    assert.match(c.calls[1].at(-1)!.content, /<observation/);
    assert.match(c.calls[1].at(-1)!.content, /42/);
    assert.deepEqual(events, ["thinking", "execute", "observation", "thinking", "solution"]);
  });

  it("allows think-only turns and then executes", async () => {
    const c = completer([
      "<think>still thinking</think>",
      "<think>now run it</think><execute>print('ok')</execute>",
      "<think>done</think><solution>ok</solution>",
    ]);
    const e = executor();
    const result = await runBiomniA1({ query: "q", complete: c.fn, executor: e });
    assert.equal(result.answer, "ok");
    assert.deepEqual(e.codes, ["print('ok')"]);
    assert.equal(result.rounds, 3);
  });

  it("keeps thinking past the old two-round cap, then executes", async () => {
    const script = Array.from({ length: 6 }, (_, i) => `<think>reasoning ${i}</think>`).concat(
      "<think>now act</think><execute>print('after six')</execute>",
      "<think>done</think><solution>after six</solution>",
    );
    const c = completer(script);
    const e = executor();
    const result = await runBiomniA1({ query: "q", complete: c.fn, executor: e });
    assert.equal(result.answer, "after six");
    assert.deepEqual(e.codes, ["print('after six')"]);
    assert.equal(result.rounds, 8);
    assert.equal(result.error, undefined);
  });

  it("stops after two consecutive malformed responses", async () => {
    const c = completer(["plain one", "plain two", "<think>x</think><solution>never</solution>"]);
    const result = await runBiomniA1({ query: "q", complete: c.fn, executor: executor() });
    assert.match(result.answer, /repeated parsing errors/i);
    assert.equal(result.error, "a1_parse_error:no_tags");
    assert.equal(c.count(), 2);
  });

  it("has no 100-round product wall", async () => {
    const rounds = 150;
    const script = Array.from({ length: rounds }, (_, i) =>
      `<think>round ${i}</think><execute>print(${i})</execute>`,
    ).concat("<think>done</think><solution>finished</solution>");
    const c = completer(script);
    const e = executor();
    const result = await runBiomniA1({ query: "long", complete: c.fn, executor: e });
    assert.equal(result.answer, "finished");
    assert.equal(result.rounds, rounds + 1);
    assert.equal(e.codes.length, rounds);
  });

  it("turns executor failures into an observation instead of a fake success", async () => {
    const c = completer([
      "<think>run</think><execute>raise SystemExit(1)</execute>",
      "<think>failed</think><solution>It failed.</solution>",
    ]);
    const e = executor({ ok: false, stdout: "", stderr: "boom", exitCode: 1 });
    const result = await runBiomniA1({ query: "q", complete: c.fn, executor: e });
    assert.equal(result.answer, "It failed.");
    const observation = result.events.find((ev) => ev.type === "observation");
    assert.ok(observation && observation.type === "observation");
    if (observation.type === "observation") {
      assert.match(observation.text, /boom/);
      assert.match(observation.text, /ok="false"/);
    }
  });

  it("summarizes an interrupted turn instead of a bare stop", async () => {
    const c = completer([
      "<think>one</think><execute>print(1)</execute>",
      "<think>two</think><execute>print(2)</execute>",
    ]);
    const result = await runBiomniA1({
      query: "walk me through it",
      complete: c.fn,
      executor: executor(),
      maxRounds: 2,
    });
    assert.equal(result.error, "a1_round_limit:2");
    assert.match(result.answer, /reached the maximum number of steps/);
    assert.match(result.answer, /Task: walk me through it/);
    assert.match(result.answer, /Steps executed: 2/);
    assert.match(result.answer, /Last step: /);
    assert.doesNotMatch(result.answer, /round limit/i);
  });
});
