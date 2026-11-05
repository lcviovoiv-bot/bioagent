/**
 * Focused end-to-end harness for the strict Biomni A1 chat path.
 *
 * No provider and no worker: the model and the sandbox are the same injection
 * seams production uses (`complete` / `executor` in `runStrictA1Turn`), so this
 * file proves the turn contract without network access:
 *   - scripted <think>/<execute>/<observation>/<solution> round trip,
 *   - per-round thinking compaction for the persisted transcript,
 *   - no 100-round ceiling on the tool chain,
 *   - the strict turn has no card/approval channel at all.
 *
 * `tests/a1-worker-http.test.ts` covers the HTTP executor seam and
 * `tests/a1-strict-engine.test.ts` covers `runZhisheng` + the SSE route.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runStrictA1Turn } from "../src/lib/agent/biomni/a1-turn";
import type { A1Completion, A1Event, A1ExecOutcome, A1Message } from "../src/lib/agent/biomni/a1-loop";

type ScriptStep = {
  text: string;
  /** Streaming deltas; defaults to one delta containing the whole response. */
  deltas?: string[];
};

/** A model that always answers with the next scripted A1 response. */
function scriptedModel(script: ScriptStep[]) {
  const calls: A1Message[][] = [];
  let index = 0;
  return {
    calls,
    get count() { return index; },
    async complete(messages: A1Message[], onDelta: (text: string) => void): Promise<A1Completion> {
      calls.push(messages.map((message) => ({ ...message })));
      // The final step repeats forever so an extra model call cannot hide a
      // protocol bug behind an out-of-range index.
      const step = script[Math.min(index, script.length - 1)];
      index += 1;
      for (const delta of step.deltas ?? [step.text]) onDelta(delta);
      return { text: step.text, totalTokens: 7 };
    },
  };
}

/** An executor that records the code the model asked to run. */
function recordingExecutor(stdout = "42\n", overrides: Partial<A1ExecOutcome> = {}) {
  const codes: string[] = [];
  const state = { closed: 0 };
  return {
    codes,
    state,
    executor: {
      async execute(code: string): Promise<A1ExecOutcome> {
        codes.push(code);
        return {
          ok: true, runtime: "python", stdout, stderr: "", exitCode: 0, timedOut: false, ...overrides,
        };
      },
      async close(): Promise<void> { state.closed += 1; },
    },
  };
}

const eventTypes = (events: A1Event[]) => events.map((event) => event.type);

describe("strict A1 turn end to end (injected model + executor)", () => {
  it("runs <think>/<execute>/<observation>/<solution> and returns compact events", async () => {
    const model = scriptedModel([
      { text: "<think>I will compute the sum.</think><execute>print(40 + 2)</execute>", deltas: ["<think>I will ", "compute the sum.</think>", "<execute>print(40 + 2)</execute>"] },
      { text: "<think>The observation shows 42.</think><solution>The sum is 42.</solution>" },
    ]);
    const sandbox = recordingExecutor("42\n");
    const streamed: A1Event[] = [];

    const result = await runStrictA1Turn({
      query: "What is 40 + 2?",
      conversationId: "conv_e2e_sum",
      history: [{ role: "assistant", content: "Earlier we discussed arithmetic." }],
      context: { projectId: "p_e2e" },
      complete: model.complete,
      executor: sandbox.executor,
      onEvent: (event) => streamed.push(event),
    });

    assert.equal(result.reply, "The sum is 42.");
    assert.equal(result.rounds, 2);
    assert.equal(result.totalTokens, 14);
    assert.deepEqual(sandbox.codes, ["print(40 + 2)"]);
    assert.equal(sandbox.state.closed, 1, "the per-turn worker session is closed exactly once");

    // Live stream: every thinking delta was forwarded, then execute/observation.
    assert.deepEqual(eventTypes(streamed), [
      "thinking", "thinking", "thinking", "execute", "observation", "thinking", "solution",
    ]);

    // Persisted transcript: thinking is compacted to one step per round, so the
    // stored message cannot grow with the token stream.
    assert.deepEqual(eventTypes(result.events), [
      "thinking", "execute", "observation", "thinking", "solution",
    ]);
    const firstThinking = result.events[0];
    assert.equal(firstThinking.type, "thinking");
    if (firstThinking.type === "thinking") {
      assert.equal(firstThinking.round, 0);
      assert.equal(firstThinking.text, "<think>I will compute the sum.</think><execute>print(40 + 2)</execute>",
        "streamed deltas are concatenated in arrival order");
    }

    assert.deepEqual(result.thinking.map((step) => step.round), [0, 1]);
    assert.match(result.thinking[0].text, /compute the sum/);
    assert.match(result.thinking[1].text, /observation shows 42/);

    const observation = result.events.find((event) => event.type === "observation");
    assert.ok(observation && observation.type === "observation");
    if (observation) {
      assert.equal(observation.round, 0);
      assert.match(observation.text, /^<observation runtime="python" ok="true" exit="0" timed_out="false">/);
      assert.match(observation.text, /42/);
    }

    // The real observation was fed back to the model, not a fabricated success.
    const secondCall = model.calls[1];
    assert.equal(secondCall[0].role, "system");
    assert.equal(secondCall[1].content, "Earlier we discussed arithmetic.");
    assert.equal(secondCall[2].content, "What is 40 + 2?");
    assert.equal(secondCall[3].role, "assistant");
    assert.match(secondCall[3].content ?? "", /<execute>print\(40 \+ 2\)<\/execute>/);
    assert.equal(secondCall[4].role, "user");
    assert.match(secondCall[4].content ?? "", /<observation runtime="python" ok="true"/);
  });

  it("does not stop a 150-round tool chain at a 100-round wall", async () => {
    const rounds = 150;
    const script: ScriptStep[] = Array.from({ length: rounds }, (_, round) => ({
      text: `<think>step ${round}</think><execute>print(${round})</execute>`,
    }));
    script.push({ text: "<think>done</think><solution>finished after 150 rounds</solution>" });

    const model = scriptedModel(script);
    const sandbox = recordingExecutor("ok\n");
    const result = await runStrictA1Turn({
      query: "run a long chain",
      conversationId: "conv_e2e_long",
      history: [],
      context: {},
      complete: model.complete,
      executor: sandbox.executor,
      onUsage: () => undefined,
    });

    assert.equal(result.reply, "finished after 150 rounds");
    assert.equal(result.rounds, rounds + 1);
    assert.equal(model.count, rounds + 1);
    assert.equal(sandbox.codes.length, rounds);
    assert.equal(sandbox.codes[0], "print(0)");
    assert.equal(sandbox.codes[rounds - 1], `print(${rounds - 1})`);
    assert.equal(sandbox.state.closed, 1);

    const observations = result.events.filter((event) => event.type === "observation");
    assert.equal(observations.length, rounds, "every execute round produced a real observation");
    assert.equal(result.events.filter((event) => event.type === "execute").length, rounds);
    assert.equal(result.events.filter((event) => event.type === "thinking").length, rounds + 1);
    assert.equal(result.events.length, rounds * 3 + 2);
    assert.equal(result.events.at(-1)?.type, "solution");
    assert.ok(!result.events.some((event) => event.type === "parse_error"));
    assert.equal(result.totalTokens, (rounds + 1) * 7);
  });

  it("has no plan/approval card channel: the turn only returns text and A1 events", async () => {
    const model = scriptedModel([
      { text: "<think>Just answer.</think><solution>The answer is 7.</solution>" },
    ]);
    const sandbox = recordingExecutor();
    const result = await runStrictA1Turn({
      query: "What is 3 + 4?",
      conversationId: "conv_e2e_no_cards",
      history: [],
      context: {},
      complete: model.complete,
      executor: sandbox.executor,
    });

    // The strict turn cannot mint a plan/proposal/approval card: its result type
    // has no cards field and the only side effects are the model + executor.
    assert.deepEqual(Object.keys(result).sort(), ["events", "reply", "rounds", "thinking", "totalTokens"]);
    assert.equal("cards" in result, false);
    assert.equal("clarification" in result, false);
    assert.deepEqual(eventTypes(result.events), ["thinking", "solution"]);
    assert.deepEqual(sandbox.codes, [], "nothing executed, so no plan/approval step ran");
    assert.equal(sandbox.state.closed, 1);
    assert.doesNotMatch(result.reply, /approval|approve|plan card|计划卡/i);
  });
});
