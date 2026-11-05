/**
 * Transport-level robustness tests for the chat SSE client
 * (`streamZhisheng` / `submitClarificationTurn`).
 *
 * Everything here runs against fake `fetch` streams — no provider, no network,
 * no database. The cases are the ones a real network produces and a local
 * socket hides: a client abort mid-turn, a proxy that rewrites line endings, a
 * stream that is cut without `done`, duplicate frames, a very long thinking
 * stream, and a reconnect that replays a stored strict-A1 turn from its
 * `a1Events` instead of re-running it.
 */
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  streamZhisheng,
  submitClarificationTurn,
  type A1StreamEvent,
  type StreamError,
} from "../src/lib/agent/stream-client";
import { replayTurnFrames, sendTurnFrames } from "../src/lib/agent/chat-turn-frames";

const encoder = new TextEncoder();
const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

const restores: Array<() => void> = [];
afterEach(() => {
  while (restores.length) restores.pop()?.();
});

/**
 * A fetch stub whose response body is the given chunks. `hang` keeps the body
 * open; `errorOnAbort: false` models a body that keeps streaming after the
 * fetch signal aborts (a proxied connection that is slow to notice).
 */
function stubFetch(
  chunks: Array<string | Uint8Array>,
  options: { hang?: boolean; errorOnAbort?: boolean } = {},
) {
  const state = { cancelled: 0, aborted: 0 };
  let enqueue: (chunk: Uint8Array) => void = () => {};
  let end: () => void = () => {};
  const original = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const signal = init?.signal ?? null;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        enqueue = (chunk) => {
          try {
            controller.enqueue(chunk);
          } catch {
            /* closed */
          }
        };
        end = () => {
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        };
        for (const chunk of chunks) enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
        if (!options.hang) end();
        signal?.addEventListener("abort", () => {
          state.aborted += 1;
          if (options.errorOnAbort === false) return;
          // A real fetch errors the body reader when the signal aborts.
          try {
            controller.error(new DOMException("aborted", "AbortError"));
          } catch {
            /* already closed */
          }
        }, { once: true });
      },
      cancel() {
        state.cancelled += 1;
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  const restore = () => {
    globalThis.fetch = original;
  };
  restores.push(restore);
  return { state, restore, send: (text: string) => enqueue(encoder.encode(text)), end: () => end() };
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(predicate: () => boolean, timeoutMs = 4000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("condition not met in time");
    await delay(5);
  }
}

describe("client abort mid-stream", () => {
  it("settles once with onAbort, keeps the tokens it already had and stops dispatching", async () => {
    const { state } = stubFetch([
      frame("a1", { type: "thinking", round: 0, text: "step-1" }),
      frame("a1", { type: "thinking", round: 0, text: "step-2" }),
    ], { hang: true });
    const seen: string[] = [];
    let aborts = 0;
    let errors = 0;
    let dones = 0;

    const { abort } = streamZhisheng({ query: "long turn" }, {
      onA1Event: (event: A1StreamEvent) => seen.push(event.type === "thinking" ? event.text : event.type),
      onAbort: () => { aborts += 1; },
      onError: () => { errors += 1; },
      onDone: () => { dones += 1; },
    });

    await until(() => seen.length === 2);
    abort();
    abort(); // the second cancel is a no-op
    await delay(30);

    assert.equal(aborts, 1, "abort reports exactly once");
    assert.equal(errors, 0, "a client cancel is not a server error");
    assert.equal(dones, 0);
    assert.deepEqual(seen, ["step-1", "step-2"]);
    assert.ok(state.aborted >= 1, "the fetch signal was aborted so the provider call stops");
  });

  it("drops frames the server keeps sending after abort and releases the reader", async () => {
    // A body that does not notice the abort immediately (proxied connection).
    const stub = stubFetch([frame("a1", { type: "thinking", round: 0, text: "before" })], {
      hang: true,
      errorOnAbort: false,
    });
    const seen: string[] = [];
    let aborts = 0;
    const { abort } = streamZhisheng({ query: "q" }, {
      onA1Event: (event: A1StreamEvent) => seen.push(event.type === "thinking" ? event.text : event.type),
      onAbort: () => { aborts += 1; },
    });
    await until(() => seen.length === 1);
    abort();
    // The server writes more tokens after the browser cancelled.
    stub.send(frame("a1", { type: "thinking", round: 0, text: "after-abort" }));
    stub.send(frame("done", {}));
    await delay(30);
    assert.equal(aborts, 1);
    assert.deepEqual(seen, ["before"], "no token is dispatched after abort");
    assert.ok(stub.state.cancelled >= 1, "the body reader is released");
  });

  it("rejects a clarification submission as aborted instead of leaving it pending", async () => {
    stubFetch([frame("a1", { type: "thinking", round: 0, text: "partial" })], { hang: true });
    const turn = submitClarificationTurn({
      query: "clarify",
      clarification: {
        cardId: "card-1",
        submissionId: "attempt-1",
        answers: [{ questionId: "source", optionIds: ["counts"] }],
      },
    });
    await delay(20);
    turn.abort();
    const error = await turn.promise.then(() => null, (e: StreamError) => e);
    assert.ok(error, "abort must settle the promise");
    assert.equal(error?.aborted, true);
  });
});

describe("proxy line endings and chunk boundaries", () => {
  it("parses CRLF frames written by a normalising proxy", async () => {
    const crlf = (event: string, data: unknown) =>
      `event: ${event}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`;
    stubFetch([
      crlf("a1", { type: "thinking", round: 0, text: "crlf" }),
      crlf("reply", { reply: "answer" }),
      crlf("done", { conversationId: "c-1" }),
    ]);
    let reply = "";
    let done: { conversationId?: string } | null = null;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("stream never settled")), 4000);
      streamZhisheng({ query: "q" }, {
        onReply: (text) => { reply = text; },
        onDone: (payload) => { clearTimeout(timer); done = payload; resolve(); },
        onError: (error) => { clearTimeout(timer); reject(new Error(error.message)); },
      });
    });
    assert.equal(reply, "answer");
    assert.equal(done?.conversationId, "c-1");
  });

  it("reassembles a multi-byte character split across chunks", async () => {
    const bytes = encoder.encode(frame("reply", { reply: "智生 42" }));
    // Split inside the first Chinese character (3 bytes wide).
    const head = bytes.slice(0, 12);
    const tail = bytes.slice(12);
    stubFetch([head, tail, frame("done", { conversationId: "c-2" })]);
    let reply = "";
    await new Promise<void>((resolve, reject) => {
      streamZhisheng({ query: "q" }, {
        onReply: (text) => { reply = text; },
        onDone: () => resolve(),
        onError: (error) => reject(new Error(error.message)),
      });
    });
    assert.equal(reply, "智生 42");
  });
});

describe("terminal frames and duplicates", () => {
  it("ignores a token that arrives after done in the same chunk", async () => {
    stubFetch([
      frame("done", { conversationId: "c-3" }) + frame("a1", { type: "thinking", round: 0, text: "after-done" }),
    ]);
    const seen: string[] = [];
    let dones = 0;
    let errors = 0;
    await new Promise<void>((resolve) => {
      streamZhisheng({ query: "q" }, {
        onA1Event: (event: A1StreamEvent) => seen.push(event.type === "thinking" ? event.text : event.type),
        onDone: () => { dones += 1; resolve(); },
        onError: () => { errors += 1; },
      });
    });
    await delay(10);
    assert.deepEqual(seen, [], "no token event after done");
    assert.equal(dones, 1);
    assert.equal(errors, 0);
  });

  it("dispatches a duplicated reply only once", async () => {
    stubFetch([
      frame("reply", { reply: "same" }),
      frame("reply", { reply: "same" }),
      frame("done", {}),
    ]);
    const replies: string[] = [];
    await new Promise<void>((resolve, reject) => {
      streamZhisheng({ query: "q" }, {
        onReply: (reply) => replies.push(reply),
        onDone: () => resolve(),
        onError: (error) => reject(new Error(error.message)),
      });
    });
    assert.deepEqual(replies, ["same"]);
  });

  it("dispatches a duplicated done only once", async () => {
    stubFetch([frame("done", { conversationId: "c-4" }), frame("done", { conversationId: "c-4" })]);
    let dones = 0;
    let errors = 0;
    await new Promise<void>((resolve) => {
      streamZhisheng({ query: "q" }, {
        onDone: () => { dones += 1; resolve(); },
        onError: () => { errors += 1; },
      });
    });
    await delay(10);
    assert.equal(dones, 1);
    assert.equal(errors, 0);
  });

  it("ignores unknown events so older clients keep working", async () => {
    stubFetch([
      frame("future_event", { anything: true }),
      frame("reply", { reply: "ok" }),
      frame("done", {}),
    ]);
    let replied = "";
    let errors = 0;
    await new Promise<void>((resolve) => {
      streamZhisheng({ query: "q" }, {
        onReply: (reply) => { replied = reply; },
        onDone: () => resolve(),
        onError: () => { errors += 1; },
      });
    });
    assert.equal(replied, "ok");
    assert.equal(errors, 0);
  });
});

describe("truncated streams", () => {
  it("reports a retryable interruption when the stream closes without done", async () => {
    stubFetch([frame("reply", { reply: "partial" })]);
    const error = await new Promise<StreamError | null>((resolve) => {
      streamZhisheng({ query: "q" }, {
        onDone: () => resolve(null),
        onError: (e) => resolve(e),
      });
    });
    assert.ok(error);
    assert.equal(error?.retryable, true);
    assert.match(error?.message ?? "", /中断/);
  });
});

describe("very long thinking stream", () => {
  it("delivers thousands of token frames in order without quadratic copying", async () => {
    const total = 40_000;
    const frames = new Array<string>(total);
    for (let index = 0; index < total; index += 1) {
      frames[index] = frame("a1", { type: "thinking", round: 0, text: String(index) });
    }
    // One large chunk: the old splitter copied the remaining buffer per frame.
    stubFetch([frames.join("") + frame("done", {})]);
    const seen: string[] = [];
    let dones = 0;
    const started = Date.now();
    await new Promise<void>((resolve, reject) => {
      streamZhisheng({ query: "q" }, {
        onA1Event: (event: A1StreamEvent) => {
          if (event.type === "thinking") seen.push(event.text);
        },
        onDone: () => { dones += 1; resolve(); },
        onError: (error) => reject(new Error(error.message)),
      });
    });
    const elapsed = Date.now() - started;
    assert.equal(seen.length, total);
    assert.equal(seen[0], "0");
    assert.equal(seen[total - 1], String(total - 1));
    assert.equal(dones, 1);
    assert.ok(elapsed < 5000, `long stream took ${elapsed}ms`);
  });
});

describe("reconnect / replay from persisted a1Events", () => {
  const stored = {
    reply: "The sum is 42.",
    cards: [],
    thinking: [
      { round: 0, text: "I will compute the sum.", source: "narrative" as const },
      { round: 1, text: "The observation shows 42.", source: "narrative" as const },
    ],
    a1Events: [
      { type: "thinking", round: 0, text: "I will compute the sum." },
      { type: "execute", round: 0, code: "print(40 + 2)" },
      { type: "observation", round: 0, text: "42" },
      { type: "thinking", round: 1, text: "The observation shows 42." },
      { type: "solution", round: 1, text: "The sum is 42." },
    ],
  };

  it("replays the structured A1 stream once, with one reply and one done", async () => {
    const frames = replayTurnFrames(stored, { conversationId: "c-5", replayed: true });
    assert.deepEqual(frames.map((f) => f.event), [
      "a1", "a1", "a1", "a1", "a1", "reply", "cards", "done",
    ]);
    assert.equal(frames.filter((f) => f.event === "reply").length, 1);
    assert.equal(frames.filter((f) => f.event === "done").length, 1);
    assert.equal(frames.filter((f) => f.event === "thinking").length, 0, "derived thinking is not replayed on top of a1");

    stubFetch(frames.map((f) => frame(f.event, f.data)));
    const seen: string[] = [];
    const replies: string[] = [];
    let dones = 0;
    const donePayload = await new Promise<{ conversationId?: string; replayed?: boolean }>((resolve, reject) => {
      streamZhisheng({ query: "same turn again" }, {
        onA1Event: (event) => seen.push(event.type),
        onReply: (reply) => replies.push(reply),
        onDone: (payload) => { dones += 1; resolve(payload); },
        onError: (error) => reject(new Error(error.message)),
      });
    });
    assert.deepEqual(seen, ["thinking", "execute", "observation", "thinking", "solution"]);
    assert.deepEqual(replies, ["The sum is 42."]);
    assert.equal(dones, 1);
    assert.equal(donePayload.conversationId, "c-5");
    assert.equal(donePayload.replayed, true);
  });

  it("still replays flat thinking for turns persisted before the A1 protocol", async () => {
    const legacy = { reply: "old answer", cards: [], thinking: [{ round: 0, text: "old thinking" }] };
    const frames = replayTurnFrames(legacy, { conversationId: "c-6", replayed: true });
    assert.deepEqual(frames.map((f) => f.event), ["thinking", "reply", "cards", "done"]);
  });

  it("never writes frames after the terminal replay frame", async () => {
    const frames = replayTurnFrames(stored, { conversationId: "c-7", replayed: true });
    stubFetch([frames.map((f) => frame(f.event, f.data)).join("") + frame("a1", { type: "thinking", round: 9, text: "late" })]);
    const seen: string[] = [];
    await new Promise<void>((resolve, reject) => {
      streamZhisheng({ query: "replay" }, {
        onA1Event: (event) => seen.push(event.type),
        onDone: () => resolve(),
        onError: (error) => reject(new Error(error.message)),
      });
    });
    assert.deepEqual(seen, ["thinking", "execute", "observation", "thinking", "solution"]);
  });
});

describe("sendTurnFrames", () => {
  it("writes frames in order", () => {
    const written: Array<[string, unknown]> = [];
    sendTurnFrames((event, data) => written.push([event, data]), [
      { event: "a1", data: { type: "thinking", round: 0, text: "x" } },
      { event: "done", data: { conversationId: "c" } },
    ]);
    assert.deepEqual(written.map(([event]) => event), ["a1", "done"]);
  });
});
