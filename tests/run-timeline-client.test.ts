import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import React from "react";
import {
  RunEventClient,
  RUN_EVENT_TERMINAL,
  type RunEventClientError,
  type RunTimelineEvent,
} from "../src/lib/agent/run-event-client";
import { useRunEvents } from "../src/lib/agent/use-run-events";

/**
 * WB5A — bounded SSE client + hook lifecycle.
 *
 * Part 1 drives the client through the #245 protocol with fake fetch streams:
 * ordering, duplicates-after-reconnect, cursor gaps, oversized/bad frames, the
 * event budget, 403 reset, 404, retry budget and stop() semantics.
 *
 * Part 2 mounts the REAL hook in jsdom (from the project or an explicitly
 * configured external test dependency directory; react-dom comes from the repo) and
 * proves the React lifecycle itself: exactly one subscription per mount, clean
 * teardown on unmount (in-flight fetch aborted, no leaked timers), run switch
 * drops the previous subscription and ignores its late responses, 403 clears
 * accumulated events. Pure-parser assertions alone would not prove any of this.
 */

const encoder = new TextEncoder();

it("cancels a non-success response body before giving up or reconnecting", async () => {
  let cancelled = 0;
  let signal: AbortSignal | undefined;
  const instance = new RunEventClient({
    runId: "body-cleanup",
    maxRetries: 0,
    onEvents: () => undefined,
    fetchImpl: async (_url, init) => {
      signal = init?.signal as AbortSignal;
      return new Response(new ReadableStream({ cancel() { cancelled++; } }), { status: 503 });
    },
  });
  await instance.start();
  assert.equal(cancelled, 1, "the unconsumed error response must be cancelled");
  assert.equal(signal?.aborted, true, "the old request must be aborted before releasing its controller");
});

function frame(seq: number, type: string, payload: unknown): string {
  return `id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
}

function sse(chunks: string[], init?: { status?: number }): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: init?.status ?? 200, headers: { "content-type": "text/event-stream" } });
}

type RecordedFetch = { url: string; signal: AbortSignal };

function recorder(responses: (RecordedFetch) => Response) {
  const calls: RecordedFetch[] = [];
  const fetchImpl: typeof fetch = (input, init) => {
    const url = String(input);
    const signal = (init?.signal as AbortSignal) ?? new AbortController().signal;
    calls.push({ url, signal });
    return Promise.resolve(responses({ url, signal }));
  };
  return { calls, fetchImpl };
}

function client(opts: Partial<ConstructorParameters<typeof RunEventClient>[0]> & { onEvents: (b: RunTimelineEvent[]) => void }) {
  return new RunEventClient({
    runId: "run-1",
    backoffInitialMs: 1,
    backoffMaxMs: 4,
    maxRetries: 3,
    ...opts,
  });
}

function collect() {
  const events: RunTimelineEvent[] = [];
  const resets: number[] = [];
  const states: string[] = [];
  const errors: RunEventClientError[] = [];
  return {
    events,
    resets,
    states,
    errors,
    onEvents: (batch: RunTimelineEvent[]) => events.push(...batch),
    onReset: () => resets.push(Date.now()),
    onState: (state: string, error: RunEventClientError | null) => {
      states.push(state);
      if (error) errors.push(error);
    },
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("RunEventClient: #245 protocol and hard bounds", () => {
  it("delivers events in seq order, ignores retry/keepalive frames, closes on the terminal event", async () => {
    const log = collect();
    const { fetchImpl } = recorder(() =>
      sse([
        "retry: 2000\n\n",
        ": keepalive 0\n\n",
        frame(1, "progress", { step: 1 }),
        frame(2, "log", { message: "对齐中" }),
        frame(3, "completed", { summary: "ok" }),
      ]),
    );
    const c = client({ fetchImpl, ...log });
    await c.start();
    assert.deepEqual(log.events.map((e) => [e.seq, e.type]), [[1, "progress"], [2, "log"], [3, "completed"]]);
    assert.deepEqual(log.events.map((e) => e.payload), [{ step: 1 }, { message: "对齐中" }, { summary: "ok" }]);
    assert.equal(log.states.at(-1), "closed");
    assert.equal(log.errors.length, 0);
    assert.equal(c.currentCursor, 3);
  });

  it("resumes from the cursor after a bare disconnect and drops the replayed duplicate", async () => {
    const log = collect();
    const { calls, fetchImpl } = recorder(({ url }) => {
      if (!url.includes("after=")) return sse([frame(1, "progress", { step: 1 }), frame(2, "progress", { step: 2 })]);
      return sse([frame(2, "progress", { step: 2 }), frame(3, "completed", { ok: true })]);
    });
    const c = client({ fetchImpl, ...log });
    void c.start();
    await sleep(30);
    assert.deepEqual(log.events.map((e) => e.seq), [1, 2, 3], "the replayed duplicate seq 2 is dropped once");
    assert.ok(calls[1]?.url.includes("after=2"), "the reconnect carries the acknowledged cursor");
    assert.equal(log.states.at(-1), "closed");
  });

  it("a cursor gap is a stable error — the client never jumps a cursor and hides loss", async () => {
    const log = collect();
    const { fetchImpl } = recorder(() => sse([frame(1, "progress", {}), frame(3, "progress", {})]));
    const c = client({ fetchImpl, ...log });
    await c.start();
    assert.equal(log.errors[0]?.code, "cursor_gap");
    assert.deepEqual(log.events.map((e) => e.seq), [1]);
    assert.equal(c.currentCursor, 1, "cursor stops before the gap");
  });

  it("an oversized frame stops with a stable error instead of buffering it", async () => {
    const log = collect();
    const huge = "x".repeat(256 * 1024 + 10);
    const { fetchImpl } = recorder(() => sse([frame(1, "progress", {}), `id: 2\nevent: progress\ndata: ${huge}\n\n`]));
    const c = client({ fetchImpl, ...log, maxFrameBytes: 256 * 1024 });
    await c.start();
    assert.equal(log.errors[0]?.code, "frame_too_large");
    assert.equal(c.currentCursor, 1);
  });

  it("enforces the UTF-8 byte ceiling for a multibyte frame split across chunks", async () => {
    const log = collect();
    const bytes = encoder.encode(`id: 1\nevent: progress\ndata: ${JSON.stringify("🧬".repeat(40))}\n\n`);
    const chunks = Array.from({ length: bytes.length }, (_, index) => bytes.slice(index, index + 1));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
    const { fetchImpl } = recorder(() => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
    const c = client({ fetchImpl, ...log, maxFrameBytes: 150 });
    await c.start();
    assert.equal(log.errors[0]?.code, "frame_too_large");
    assert.equal(c.currentCursor, 0, "the oversized frame must not advance the cursor");
  });

  it("bounds an oversized incomplete frame by encoded bytes", async () => {
    const log = collect();
    const chunks = ["id: 1\nevent: progress\ndata: ", ...Array(40).fill("🧬"), "\n"];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    const { fetchImpl } = recorder(() => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
    const c = client({ fetchImpl, ...log, maxFrameBytes: 150 });
    await c.start();
    assert.equal(log.errors[0]?.code, "frame_too_large");
    assert.equal(c.currentCursor, 0);
  });

  it("a non-JSON data payload stops the subscription (bad_frame)", async () => {
    const log = collect();
    const { fetchImpl } = recorder(() => sse(["id: 1\nevent: progress\ndata: {not-json\n\n"]));
    const c = client({ fetchImpl, ...log });
    await c.start();
    assert.equal(log.errors[0]?.code, "bad_frame");
  });

  it("403 resets accumulated events and stops (ownership lost mid-stream)", async () => {
    const log = collect();
    const { calls, fetchImpl } = recorder(({ url }) =>
      url.includes("after=") ? new Response("{}", { status: 403 }) : sse([frame(1, "progress", {})]),
    );
    const c = client({ fetchImpl, ...log });
    void c.start();
    await sleep(30);
    assert.equal(log.errors[0]?.code, "forbidden");
    assert.equal(log.resets.length, 1, "events seen so far must be dropped");
    assert.equal(calls.length, 2, "no further reconnects after a stable 403");
  });

  it("404 is a stable stop (missing or foreign run — no leak probing)", async () => {
    const log = collect();
    const { calls, fetchImpl } = recorder(() => new Response("{}", { status: 404 }));
    const c = client({ fetchImpl, ...log });
    await c.start();
    assert.equal(log.errors[0]?.code, "run_not_found");
    assert.equal(calls.length, 1);
  });

  it("the accepted-event budget is a hard bound", async () => {
    const log = collect();
    const { fetchImpl } = recorder(() =>
      sse([frame(1, "progress", {}), frame(2, "progress", {}), frame(3, "progress", {}), frame(4, "progress", {})]),
    );
    const c = client({ fetchImpl, ...log, maxEvents: 3 });
    await c.start();
    assert.equal(log.errors[0]?.code, "event_budget_exhausted");
    assert.equal(log.events.length, 3);
  });

  it("endless bare disconnects exhaust the retry budget with backoff, then stop", async () => {
    const log = collect();
    const { calls, fetchImpl } = recorder(() => sse([frame(1, "progress", {})]));
    const c = client({ fetchImpl, ...log, maxRetries: 2 });
    void c.start();
    await sleep(80);
    assert.equal(log.errors[0]?.code, "max_retries");
    assert.equal(calls.length, 3, "initial + 2 retries");
    assert.ok(log.states.includes("reconnecting"), "backoff states were reported");
  });

  it("stop() aborts the in-flight fetch, clears timers and stays non-error", async () => {
    const log = collect();
    let releaseStream: ((chunks: string[]) => void) | null = null;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        releaseStream = (chunks) => {
          for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
          controller.close();
        };
      },
    });
    const { fetchImpl } = recorder(() => new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }));
    const c = client({ fetchImpl, ...log });
    void c.start();
    await sleep(5);
    const signal = (c as unknown as { controller: AbortController | null }).controller?.signal;
    c.stop();
    assert.ok(signal?.aborted, "the in-flight fetch was aborted on stop");
    releaseStream?.([frame(2, "progress", {})]);
    await sleep(10);
    assert.deepEqual(log.events, [], "a late chunk after stop never surfaces");
    assert.equal(log.errors.length, 0, "stop is not an error");
  });

  it("RUN_EVENT_TERMINAL mirrors the server terminal status words", () => {
    assert.deepEqual([...RUN_EVENT_TERMINAL].sort(), ["cancelled", "completed", "failed"]);
  });
});

describe("useRunEvents: real React lifecycle (jsdom)", () => {
  let ReactDOMClient: typeof import("react-dom/client");
  let cleanupGlobals: () => void;
  const pendingSignals: AbortSignal[] = [];
  let fetchCalls: { url: string; signal: AbortSignal }[] = [];

  function installFakeFetch(respond: (url: string) => Response) {
    fetchCalls = [];
    (globalThis as { fetch: typeof fetch }).fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const signal = (init?.signal as AbortSignal) ?? new AbortController().signal;
      fetchCalls.push({ url, signal });
      pendingSignals.push(signal);
      return Promise.resolve(respond(url));
    }) as typeof fetch;
  }

  before(async () => {
    // Prefer a normal project install. An external test dependency directory
    // may be supplied explicitly for isolated installs; never fetch implicitly.
    const requireProject = createRequire(resolve(process.cwd(), "package.json"));
    const depsDir = process.env.BIOGENIUS_TEST_DEPS_DIR;
    let jsdom: typeof import("jsdom");
    try {
      jsdom = requireProject("jsdom") as typeof import("jsdom");
    } catch (projectError) {
      if (!depsDir) {
        throw new Error("jsdom is required for lifecycle tests; install it in the project or set BIOGENIUS_TEST_DEPS_DIR to an existing install", {
          cause: projectError,
        });
      }
      const requireExternal = createRequire(resolve(depsDir, "package.json"));
      jsdom = requireExternal("jsdom") as typeof import("jsdom");
    }
    const { JSDOM } = jsdom;
    const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
      url: "http://localhost/workbench",
    });
    const g = globalThis as Record<string, unknown>;
    g.window = dom.window;
    g.document = dom.window.document;
    g.navigator = dom.window.navigator;
    g.HTMLElement = dom.window.HTMLElement;
    g.IS_REACT_ACT_ENVIRONMENT = true;
    cleanupGlobals = () => {
      delete g.window;
      delete g.document;
      delete g.navigator;
      delete g.HTMLElement;
    };
    ReactDOMClient = await import("react-dom/client");
  });

  function Probe({ runId, onLayout }: { runId: string | null; onLayout?: (snapshot: { count: number; state: string; error: string }) => void }) {
    const { events, state, error } = useRunEvents(runId);
    React.useLayoutEffect(() => {
      onLayout?.({ count: events.length, state, error: error?.code ?? "" });
    });
    return React.createElement(
      "div",
      null,
      React.createElement("span", { id: "count" }, String(events.length)),
      React.createElement("span", { id: "state" }, state),
      React.createElement("span", { id: "error" }, error?.code ?? ""),
      React.createElement(
        "ol",
        null,
        events.map((event) => React.createElement("li", { key: event.seq }, `${event.seq}:${event.type}`)),
      ),
    );
  }

  it("mounts exactly one subscription, renders batches, and tears down cleanly on unmount", async () => {
    const { act } = await import("react");
    installFakeFetch(() =>
      sse([frame(1, "progress", { step: 1 }), frame(2, "progress", { step: 2 }), frame(3, "completed", {})]),
    );
    const container = document.createElement("div");
    const root = ReactDOMClient.createRoot(container);
    await act(async () => {
      root.render(React.createElement(Probe, { runId: "run-life" }));
    });
    await act(async () => {
      await sleep(10);
    });
    assert.equal(fetchCalls.length, 1, "one subscription per mount");
    assert.equal(container.querySelector("#count")?.textContent, "3");
    assert.equal(container.querySelector("#state")?.textContent, "closed");

    await act(async () => {
      root.unmount();
    });
    // The stream had already terminated cleanly, so there is nothing in-flight
    // to abort (the abort-on-teardown semantics are pinned by the run-switch
    // test below with a deliberately pending stream) — what unmount must
    // guarantee here is that no reconnect timer fires afterwards.
    await act(async () => {
      await sleep(10);
    });
    assert.equal(fetchCalls.length, 1, "no resubscription after unmount");
  });

  it("switching runs stops the previous subscription and ignores its late response", async () => {
    const { act } = await import("react");
    let releaseA: ((chunks: string[]) => void) | null = null;
    const streamA = new ReadableStream<Uint8Array>({
      start(controller) {
        releaseA = (chunks) => {
          for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
          controller.close();
        };
      },
    });
    installFakeFetch((url) =>
      url.includes("run-a")
        ? new Response(streamA, { status: 200, headers: { "content-type": "text/event-stream" } })
        : sse([frame(1, "progress", { for: "run-b" }), frame(2, "completed", {})]),
    );
    const container = document.createElement("div");
    const root = ReactDOMClient.createRoot(container);
    await act(async () => {
      root.render(React.createElement(Probe, { runId: "run-a" }));
    });
    await act(async () => {
      root.render(React.createElement(Probe, { runId: "run-b" }));
    });
    assert.ok(fetchCalls[0].signal.aborted, "the run-a subscription was aborted on switch");
    releaseA?.([frame(1, "progress", { for: "run-a" }), frame(2, "completed", {})]);
    await act(async () => {
      await sleep(10);
    });
    assert.equal(container.querySelector("#count")?.textContent, "2");
    const items = [...container.querySelectorAll("li")].map((li) => li.textContent);
    assert.deepEqual(items, ["1:progress", "2:completed"], "only run-b events render; run-a's late frames never surface");
    await act(async () => {
      root.unmount();
    });
  });

  it("binds the first committed render synchronously to the new runId", async () => {
    const { act } = await import("react");
    installFakeFetch((url) =>
      url.includes("run-a")
        ? sse([frame(1, "completed", { for: "run-a" })])
        : sse([frame(1, "completed", { for: "run-b" })]),
    );
    const container = document.createElement("div");
    const root = ReactDOMClient.createRoot(container);
    const layouts: { count: number; state: string; error: string }[] = [];
    await act(async () => {
      root.render(React.createElement(Probe, { runId: "run-a", onLayout: (snapshot) => layouts.push(snapshot) }));
    });
    assert.deepEqual(layouts.at(-1), { count: 1, state: "closed", error: "" });

    layouts.length = 0;
    await act(async () => {
      root.render(React.createElement(Probe, { runId: "run-b", onLayout: (snapshot) => layouts.push(snapshot) }));
    });
    assert.deepEqual(layouts[0], { count: 0, state: "connecting", error: "" }, "the layout phase must never observe run-a state for run-b");
    await act(async () => root.unmount());
  });

  it("403 during a live subscription clears the accumulated events", async (t) => {
    const { act } = await import("react");
    t.mock.timers.enable({ apis: ["setTimeout"] });
    installFakeFetch((url) =>
      url.includes("after=")
        ? new Response("{}", { status: 403 })
        : sse([frame(1, "progress", { step: 1 }), frame(2, "progress", { step: 2 })]),
    );
    const container = document.createElement("div");
    const root = ReactDOMClient.createRoot(container);
    t.after(async () => { await act(async () => root.unmount()); });
    await act(async () => {
      root.render(React.createElement(Probe, { runId: "run-403" }));
    });
    assert.equal(fetchCalls.length, 1);
    assert.equal(container.querySelector("#count")?.textContent, "2");
    assert.equal(container.querySelector("#state")?.textContent, "reconnecting");
    await act(async () => {
      t.mock.timers.tick(499);
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
    assert.equal(fetchCalls.length, 1, "ownership is rechecked after the configured backoff");
    await act(async () => {
      t.mock.timers.tick(1);
      for (let i = 0; i < 20; i++) await Promise.resolve();
    });
    assert.equal(fetchCalls.length, 2);
    assert.equal(container.querySelector("#count")?.textContent, "0", "events dropped on ownership loss");
    assert.equal(container.querySelector("#error")?.textContent, "forbidden");
  });

  it("null runId stays idle and subscribes to nothing", async () => {
    const { act } = await import("react");
    installFakeFetch(() => sse([]));
    const container = document.createElement("div");
    const root = ReactDOMClient.createRoot(container);
    await act(async () => {
      root.render(React.createElement(Probe, { runId: null }));
    });
    assert.equal(container.querySelector("#state")?.textContent, "idle");
    assert.equal(fetchCalls.length, 0);
    await act(async () => {
      root.unmount();
    });
  });

  it("global jsdom teardown", () => {
    cleanupGlobals();
  });
});
