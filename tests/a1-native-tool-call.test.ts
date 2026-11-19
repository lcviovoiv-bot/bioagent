import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runBiomniA1, type A1Completion, type A1Message } from "../src/lib/agent/biomni/a1-loop";
import {
  A1_NATIVE_TOOL_CALL_CODE,
  A1_NATIVE_TOOL_CALL_CORRECTION,
  A1NativeToolCallError,
  a1NativeToolCallLeak,
  guardA1NativeToolCalls,
  hasA1NativeToolCallText,
} from "../src/lib/agent/biomni/a1-native-tool-call";

/** V4.1 requires a space after the separator; V4 does not. */
const DSML_V41 = '<think>I should run this.</think><｜｜DSML｜｜ tool_calls><｜｜DSML｜｜ invoke name="execute"><｜｜DSML｜｜ parameter name="code" string="true">print(1)</｜｜DSML｜｜ parameter></｜｜DSML｜｜ invoke></｜｜DSML｜｜ tool_calls>';
const DSML_V4 = '<think>run</think><｜｜DSML｜｜tool_calls><｜｜DSML｜｜invoke name="execute"><｜｜DSML｜｜parameter name="code" string="true">print(1)</｜｜DSML｜｜parameter></｜｜DSML｜｜invoke></｜｜DSML｜｜tool_calls>';

describe("native tool-call text detection", () => {
  it("recognises the V4.1 and V4 spellings of the DSML block", () => {
    assert.equal(hasA1NativeToolCallText(DSML_V41), true);
    assert.equal(hasA1NativeToolCallText(DSML_V4), true);
    assert.equal(hasA1NativeToolCallText('<think>x</think><｜｜DSML｜｜ invoke name="execute">'), true);
  });

  it("does not flag ordinary code, prose or a single pipe", () => {
    const samples = [
      "<think>mean per gene</think><execute>print(df.groupby('gene')['value'].mean())</execute>",
      "<think>mask</think><execute>print(flags | MASK)</execute>",
      "<solution>Use `a || b` to fall back.</solution>",
      "tool_calls is a provider field, not a tag",
      "｜｜ values are used for p-values",
      "",
    ];
    for (const sample of samples) assert.equal(hasA1NativeToolCallText(sample), false, sample);
  });

  it("finds a leak in the reply or in the persisted events", () => {
    assert.equal(a1NativeToolCallLeak({ reply: DSML_V41 }), true);
    assert.equal(a1NativeToolCallLeak({ events: [{ type: "thinking", round: 0, text: DSML_V4 }] }), true);
    assert.equal(a1NativeToolCallLeak({ events: [{ type: "solution", round: 1, text: DSML_V41 }] }), true);
    assert.equal(
      a1NativeToolCallLeak({
        reply: "ok",
        events: [
          { type: "thinking", round: 0, text: "read the file" },
          { type: "execute", round: 0, code: "print(1)" },
          { type: "observation", round: 0, text: "| ok |" },
          { type: "solution", round: 1, text: "done" },
        ],
      }),
      false,
    );
  });
});

function scripted(texts: string[]) {
  let index = 0;
  const calls: A1Message[][] = [];
  const complete = async (messages: A1Message[]): Promise<A1Completion> => {
    calls.push(messages.map((message) => ({ ...message })));
    const text = texts[Math.min(index, texts.length - 1)];
    index += 1;
    return { text, totalTokens: 10 };
  };
  return { complete, calls };
}

describe("native tool-call guard", () => {
  it("asks once for a correction and returns the corrected response", async () => {
    const inner = scripted([DSML_V41, "<think>use the tag</think><execute>print(1)</execute>"]);
    const guarded = guardA1NativeToolCalls(inner.complete);
    const result = await guarded([{ role: "user", content: "q" }], () => undefined);
    assert.equal(result.text, "<think>use the tag</think><execute>print(1)</execute>");
    assert.equal(result.totalTokens, 20);
    assert.equal(inner.calls.length, 2);
    const correction = inner.calls[1].at(-1);
    assert.equal(correction?.role, "user");
    assert.equal(correction?.content, A1_NATIVE_TOOL_CALL_CORRECTION);
    assert.match(A1_NATIVE_TOOL_CALL_CORRECTION, /<execute>/);
  });

  it("does not touch a response that never leaked", async () => {
    const inner = scripted(["<think>ok</think><solution>42</solution>"]);
    const guarded = guardA1NativeToolCalls(inner.complete);
    const result = await guarded([{ role: "user", content: "q" }], () => undefined);
    assert.equal(result.text, "<think>ok</think><solution>42</solution>");
    assert.equal(inner.calls.length, 1);
  });

  it("fails closed with a typed error when the correction is ignored", async () => {
    const inner = scripted([DSML_V41, DSML_V4]);
    const guarded = guardA1NativeToolCalls(inner.complete);
    await assert.rejects(
      () => guarded([{ role: "user", content: "q" }], () => undefined),
      (error: unknown) => error instanceof A1NativeToolCallError && error.code === A1_NATIVE_TOOL_CALL_CODE,
    );
    assert.equal(inner.calls.length, 2);
  });

  it("stops the A1 loop instead of spinning as think_only", async () => {
    // Before the guard this response was think_only on every round: no execute
    // event, no parse error, and the model's own text fed back unchanged.
    const inner = scripted([DSML_V41, DSML_V41]);
    const executed: string[] = [];
    await assert.rejects(
      () => runBiomniA1({
        query: "按 gene 和 group 求均值",
        complete: guardA1NativeToolCalls(inner.complete),
        executor: {
          execute: async (code: string) => {
            executed.push(code);
            return { ok: true, runtime: "python", stdout: "", stderr: "", exitCode: 0, timedOut: false };
          },
        },
      }),
      (error: unknown) => error instanceof A1NativeToolCallError,
    );
    assert.deepEqual(executed, []);
    assert.equal(inner.calls.length, 2);
  });
});
