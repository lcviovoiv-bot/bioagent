import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runBiomniA1, type A1Completion, type A1Message } from "../src/lib/agent/biomni/a1-loop";

type ParityCase = {
  name: string;
  responses: string[];
  kernel: Array<[string, number]>;
  loop: Array<[string, number]>;
  answer: string | null;
  divergence: string | null;
};

const fixture = JSON.parse(readFileSync(join(process.cwd(), "tests", "fixtures", "a1-kernel-parity.json"), "utf8")) as {
  executorStdout: string;
  cases: ParityCase[];
};

async function runLocalLoop(testCase: ParityCase) {
  let index = 0;
  const events: Array<[string, number]> = [];
  const result = await runBiomniA1({
    query: "q",
    complete: async (_messages: A1Message[], onDelta: (text: string) => void): Promise<A1Completion> => {
      const text = testCase.responses[Math.min(index, testCase.responses.length - 1)];
      index += 1;
      onDelta(text);
      return { text, totalTokens: 1 };
    },
    executor: {
      execute: async () => ({
        ok: true, runtime: "python", stdout: fixture.executorStdout, stderr: "", exitCode: 0, timedOut: false,
      }),
    },
    onEvent: (event) => events.push([event.type, event.round]),
  });
  return { events, answer: result.answer };
}

describe("local A1 loop event order against the shared upstream-kernel fixture", () => {
  for (const testCase of fixture.cases) {
    it(`${testCase.name}: loop order matches the recorded order`, async () => {
      const { events, answer } = await runLocalLoop(testCase);
      assert.deepEqual(events, testCase.loop);
      if (testCase.answer !== null) assert.equal(answer, testCase.answer);
    });

    if (testCase.divergence === null) {
      it(`${testCase.name}: loop and upstream kernel agree`, () => {
        assert.deepEqual(testCase.loop, testCase.kernel);
      });
    } else {
      it(`${testCase.name}: the recorded divergence is real and explained`, () => {
        assert.notDeepEqual(testCase.loop, testCase.kernel);
        assert.ok(testCase.divergence && testCase.divergence.length > 20);
      });
    }
  }
});
