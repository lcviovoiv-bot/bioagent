/**
 * Tests for the route-side SSE writer (`sseResponse`).
 *
 * The route used to inline this logic: enqueue unconditionally, `close()` in a
 * `finally` even after the client had cancelled. That produced unhandled
 * rejections on a real disconnect, tokens after `done`, and turns that closed
 * without any terminal frame. These tests drive the writer with fake runs — no
 * database, no route, no network.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sseResponse, type SseSend } from "../src/lib/agent/sse-response";
import { replayTurnFrames, sendTurnFrames } from "../src/lib/agent/chat-turn-frames";

type Frame = { event: string; data: Record<string, unknown> };

function parseFrames(text: string): Frame[] {
  const frames: Frame[] = [];
  for (const block of text.split("\n\n")) {
    if (!block.trim()) continue;
    let event = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) continue;
    frames.push({ event, data: JSON.parse(dataLines.join("\n")) as Record<string, unknown> });
  }
  return frames;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function readAll(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  return text;
}

describe("sseResponse terminal-frame rules", () => {
  it("writes frames in order and closes after done", async () => {
    const response = sseResponse(async (send) => {
      send("stage", { phase: "accepted" });
      send("a1", { type: "thinking", round: 0, text: "step" });
      send("reply", { reply: "hi" });
      send("cards", { cards: [] });
      send("done", { conversationId: "c-1" });
    });
    assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
    const frames = parseFrames(await response.text());
    assert.deepEqual(frames.map((frame) => frame.event), ["stage", "a1", "reply", "cards", "done"]);
  });

  it("drops a token written after done", async () => {
    const response = sseResponse(async (send) => {
      send("done", { conversationId: "c-1" });
      send("a1", { type: "thinking", round: 0, text: "after-done" });
      send("reply", { reply: "after-done" });
    });
    const frames = parseFrames(await response.text());
    assert.deepEqual(frames.map((frame) => frame.event), ["done"]);
  });

  it("writes a duplicated done only once", async () => {
    const response = sseResponse(async (send) => {
      send("done", { conversationId: "c-1" });
      send("done", { conversationId: "c-1" });
    });
    const frames = parseFrames(await response.text());
    assert.equal(frames.filter((frame) => frame.event === "done").length, 1);
  });

  it("drops frames written after an error frame", async () => {
    const response = sseResponse(async (send) => {
      send("error", { code: "clarification_conflict", message: "conflict", retryable: false });
      send("reply", { reply: "late" });
      send("done", {});
    });
    const frames = parseFrames(await response.text());
    assert.deepEqual(frames.map((frame) => frame.event), ["error"]);
  });

  it("writes an error frame when the run throws outside the route catch", async () => {
    const response = sseResponse(async (send) => {
      send("stage", { phase: "accepted" });
      throw new Error("boom");
    });
    const frames = parseFrames(await response.text());
    assert.deepEqual(frames.map((frame) => frame.event), ["stage", "error"]);
    assert.equal(frames[1]?.data.message, "boom");
  });

  it("writes a retryable terminal error when the run returns without one", async () => {
    const response = sseResponse(async (send) => {
      send("reply", { reply: "half" });
    });
    const frames = parseFrames(await response.text());
    assert.deepEqual(frames.map((frame) => frame.event), ["reply", "error"]);
    assert.equal(frames[1]?.data.retryable, true);
    assert.match(String(frames[1]?.data.message), /中断/);
  });

  it("can disable the missing-terminal safety net", async () => {
    const response = sseResponse(async (send) => {
      send("reply", { reply: "half" });
    }, { missingTerminal: null });
    assert.deepEqual(parseFrames(await response.text()).map((frame) => frame.event), ["reply"]);
  });

  it("honours custom terminal events", async () => {
    const response = sseResponse(async (send) => {
      send("complete", { ok: true });
      send("reply", { reply: "after" });
    }, { terminalEvents: ["complete"] });
    assert.deepEqual(parseFrames(await response.text()).map((frame) => frame.event), ["complete"]);
  });
});

describe("sseResponse abort propagation", () => {
  it("stops writing and reports no server error when the request signal aborts", async () => {
    const inbound = new AbortController();
    let runSignal: AbortSignal | null = null;
    let sawAbort = false;
    const response = sseResponse(async (send, signal) => {
      runSignal = signal;
      send("stage", { phase: "accepted" });
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => {
          sawAbort = true;
          resolve();
        }, { once: true });
      });
      // The route's late callbacks after the browser left must be dropped.
      send("a1", { type: "thinking", round: 0, text: "late" });
    }, { signal: inbound.signal });

    const reader = response.body!.getReader();
    const first = await reader.read();
    assert.match(new TextDecoder().decode(first.value), /event: stage/);

    inbound.abort();
    const rest = await readAll(reader);

    assert.equal(sawAbort, true);
    assert.equal(runSignal?.aborted, true);
    assert.doesNotMatch(rest, /event: a1/);
    assert.doesNotMatch(rest, /event: error/);
  });

  it("aborts the run signal when the consumer cancels the stream", async () => {
    let runSignal: AbortSignal | null = null;
    let sawAbort = false;
    const response = sseResponse(async (send, signal) => {
      runSignal = signal;
      send("stage", { phase: "accepted" });
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => {
          sawAbort = true;
          resolve();
        }, { once: true });
      });
    });

    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    await delay(20);

    assert.equal(sawAbort, true, "a client disconnect aborts the turn");
    assert.equal(runSignal?.aborted, true);
  });

  it("does not throw when the run writes after the client cancelled", async () => {
    let lateSend: SseSend | null = null;
    const response = sseResponse(async (send) => {
      lateSend = send;
      send("stage", { phase: "accepted" });
      await delay(10);
    });
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    assert.doesNotThrow(() => lateSend?.("a1", { type: "thinking", round: 0, text: "late" }));
    assert.doesNotThrow(() => lateSend?.("done", {}));
  });

  it("never starts a second terminal frame when the run aborts and then throws", async () => {
    const inbound = new AbortController();
    const response = sseResponse(async (send, signal) => {
      send("stage", { phase: "accepted" });
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      throw new Error("aborted turn");
    }, { signal: inbound.signal });

    const reader = response.body!.getReader();
    await reader.read();
    inbound.abort();
    const rest = await readAll(reader);
    assert.doesNotMatch(rest, /event: error/);
  });
});

describe("replayed turns through the writer", () => {
  it("writes one reply and one done for a stored strict-A1 turn", async () => {
    const frames = replayTurnFrames({
      reply: "The sum is 42.",
      cards: [],
      thinking: [{ round: 0, text: "derived summary" }],
      a1Events: [
        { type: "thinking", round: 0, text: "I will compute the sum." },
        { type: "execute", round: 0, code: "print(40 + 2)" },
        { type: "solution", round: 1, text: "The sum is 42." },
      ],
    }, { conversationId: "c-9", replayed: true });

    const response = sseResponse(async (send) => {
      sendTurnFrames(send, frames);
    });
    const parsed = parseFrames(await response.text());
    assert.deepEqual(parsed.map((frame) => frame.event), ["a1", "a1", "a1", "reply", "cards", "done"]);
    assert.equal(parsed.filter((frame) => frame.event === "reply").length, 1);
    assert.equal(parsed.filter((frame) => frame.event === "done").length, 1);
    assert.equal(parsed.at(-1)?.data.replayed, true);
  });
});
