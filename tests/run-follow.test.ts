import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { followRunEvents, runEventLabel, type FollowedRunEvent } from "../src/lib/agent/run-follow";

/**
 * Biomni streams every step into the conversation; we used to return a run id
 * and stop. These cases pin the follow loop: deliver each new event once, stop
 * on a terminal event, respect the timeout, and never spin without sleeping.
 */
function source(batches: FollowedRunEvent[][]) {
  let call = 0;
  return async () => batches[Math.min(call++, batches.length - 1)] ?? [];
}

describe("chat run follow", () => {
  it("delivers new events once and stops at the terminal event", async () => {
    const seen: FollowedRunEvent[] = [];
    const fetchEvents = source([
      [{ seq: 1, type: "queued", payload: {} }],
      [
        { seq: 2, type: "worker_started", payload: {} },
        { seq: 3, type: "worker_observation", payload: { note: "x" } },
      ],
      [{ seq: 4, type: "completed", payload: {} }],
    ]);
    const last = await followRunEvents({
      runId: "run-1",
      fetchEvents,
      onEvent: (event) => seen.push(event),
      sleep: async () => {},
      pollMs: 0,
    });
    assert.deepEqual(seen.map((e) => e.seq), [1, 2, 3, 4]);
    assert.equal(last, 4);
  });

  it("does not re-deliver events that were already seen", async () => {
    const seen: number[] = [];
    const fetchEvents = source([
      [
        { seq: 1, type: "queued", payload: {} },
        { seq: 2, type: "worker_started", payload: {} },
      ],
      [
        { seq: 1, type: "queued", payload: {} },
        { seq: 2, type: "worker_started", payload: {} },
        { seq: 3, type: "completed", payload: {} },
      ],
    ]);
    await followRunEvents({ runId: "run-2", fetchEvents, onEvent: (e) => seen.push(e.seq), sleep: async () => {}, pollMs: 0 });
    assert.deepEqual(seen, [1, 2, 3]);
  });

  it("stops on timeout instead of holding the stream forever", async () => {
    const seen: number[] = [];
    const fetchEvents = source([[{ seq: 1, type: "worker_started", payload: {} }]]);
    await followRunEvents({
      runId: "run-3",
      fetchEvents,
      onEvent: (e) => seen.push(e.seq),
      sleep: async () => {},
      pollMs: 0,
      timeoutMs: 0,
    });
    assert.equal(seen.length, 1);
  });

  it("stops when the client aborts", async () => {
    const controller = new AbortController();
    controller.abort();
    const seen: number[] = [];
    await followRunEvents({
      runId: "run-4",
      fetchEvents: source([[{ seq: 1, type: "worker_started", payload: {} }]]),
      onEvent: (e) => seen.push(e.seq),
      signal: controller.signal,
      sleep: async () => {},
      pollMs: 0,
    });
    assert.deepEqual(seen, []);
  });

  it("labels the events the chat shows", () => {
    assert.match(runEventLabel({ seq: 1, type: "worker_started", payload: {} }), /执行中/);
    assert.match(runEventLabel({ seq: 2, type: "completed", payload: {} }), /完成/);
    assert.equal(runEventLabel({ seq: 3, type: "custom_thing", payload: {} }), "custom_thing");
  });
});
