import { it } from "node:test";
import assert from "node:assert/strict";
import { RunEventClient } from "../src/lib/agent/run-event-client";
import { BoundedFrameBuffer } from "../src/lib/agent/runtime/event-stream";

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

it("clean EOF waits for backoff and resumes exactly once from the accepted cursor", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const urls: string[] = [];
  const events: number[] = [];
  const client = new RunEventClient({
    runId: "backoff",
    backoffInitialMs: 5000,
    backoffMaxMs: 5000,
    maxRetries: 3,
    onEvents: (batch) => events.push(...batch.map((event) => event.seq)),
    fetchImpl: async (url) => {
      urls.push(String(url));
      return new Response(urls.length === 1
        ? 'id: 1\nevent: progress\ndata: {}\n\nid: 2\nevent: progress\ndata: {"partial":'
        : 'id: 2\nevent: completed\ndata: {}\n\n');
    },
  });
  t.after(() => client.stop());
  await client.start();
  assert.equal(urls.length, 1);
  assert.equal(client.currentCursor, 1, "incomplete frame cannot advance the cursor");
  t.mock.timers.tick(4999);
  await flush();
  assert.equal(urls.length, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(urls.length, 2);
  assert.match(urls[1], /after=1$/);
  assert.deepEqual(events, [1, 2]);
  t.mock.timers.tick(20_000);
  await flush();
  assert.equal(urls.length, 2, "terminal stream must not leave another retry");
});

it("stop during clean EOF backoff cancels the pending reconnect", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const client = new RunEventClient({
    runId: "stop-backoff", backoffInitialMs: 5000,
    onEvents: () => undefined,
    fetchImpl: async () => { calls++; return new Response(""); },
  });
  t.after(() => client.stop());
  await client.start();
  assert.equal(calls, 1);
  client.stop();
  t.mock.timers.tick(50_000);
  await flush();
  assert.equal(calls, 1);
});

for (const producerFirst of [true, false]) {
  it(`legal frame above queue byte budget is delivered once (${producerFirst ? "push" : "take"} first)`, { timeout: 2000 }, async (t) => {
    const buffer = new BoundedFrameBuffer(2, 64 * 1024, 256 * 1024);
    t.after(() => buffer.abort());
    const signal = new AbortController().signal;
    const frame = "x".repeat(70 * 1024);
    const first = producerFirst ? buffer.push(frame, signal) : buffer.take();
    await flush();
    assert.equal(buffer.bufferedByteLength, 0, "large frame cannot enter the queue");
    const second = producerFirst ? buffer.take() : buffer.push(frame, signal);
    assert.deepEqual(await Promise.all([first, second]), producerFirst ? [true, frame] : [frame, true]);
    assert.equal(buffer.bufferedEvents, 0);
    buffer.close();
    assert.equal(await buffer.take(), null, "direct delivery cannot leave a duplicate");
  });
}

it("waiting producers hand large frames to successive consumers without duplicates", { timeout: 2000 }, async (t) => {
  const buffer = new BoundedFrameBuffer(1, 64, 256);
  t.after(() => buffer.abort());
  const signal = new AbortController().signal;
  const frames = ["a".repeat(70), "b".repeat(70)];
  const pushes = frames.map((frame) => buffer.push(frame, signal));
  assert.equal(await buffer.take(), frames[0]);
  assert.equal(await buffer.take(), frames[1]);
  assert.deepEqual(await Promise.all(pushes), [true, true]);
  assert.equal(buffer.bufferedByteLength, 0);
  buffer.close();
  assert.equal(await buffer.take(), null);
});

it("abort releases a producer waiting to hand off a legal large frame", async () => {
  const buffer = new BoundedFrameBuffer(1, 64, 256);
  const controller = new AbortController();
  const push = buffer.push("x".repeat(70), controller.signal);
  controller.abort();
  assert.equal(await push, false);
  assert.equal(buffer.bufferedEvents, 0);
  buffer.abort();
  assert.equal(await buffer.take(), null);
});

it("an aborted awakened producer passes the handoff wakeup to the next producer", { timeout: 2000 }, async (t) => {
  const buffer = new BoundedFrameBuffer(1, 64, 256);
  t.after(() => buffer.abort());
  const firstController = new AbortController();
  const first = buffer.push("a".repeat(70), firstController.signal);
  const secondFrame = "b".repeat(70);
  const second = buffer.push(secondFrame, new AbortController().signal);
  const take = buffer.take();
  firstController.abort();
  assert.equal(await first, false);
  assert.equal(await take, secondFrame);
  assert.equal(await second, true);
  assert.equal(buffer.bufferedEvents, 0);
});
