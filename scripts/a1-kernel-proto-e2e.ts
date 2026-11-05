/**
 * Live end-to-end proof for the deployed prototype a1_kernel_server.py.
 *
 * This is the "test TS transport" half of the temporary GCP deployment
 * (biomni-a1:18796 reached through an SSH local-forward). It exercises the
 * real transport against the real server process:
 *
 *   healthz        -> route is up and reports the upstream kernel mode
 *   auth           -> bearer token is required on POST/GET/DELETE
 *   normal raw     -> event:a1 x5, event:reply, event:done with mode/rounds
 *   normal via TS  -> runStrictA1Turn -> runKernelA1Turn, workerCalls=0
 *   history        -> POST history is echoed by GET record (transport -> server)
 *   cancel DELETE  -> DELETE sets cancellation, stream ends turn_cancelled
 *   cancel abort   -> AbortSignal -> transport DELETE -> record cancelled
 *   timeout        -> timeoutSeconds=1 -> event:error turn_timeout + record
 *   DELETE edges   -> unknown turn 404, missing bearer 401
 *
 * Usage (server already running, e.g. SSH forward of 127.0.0.1:18796):
 *   BIOGENIUS_A1_KERNEL=upstream \
 *   BIOGENIUS_A1_KERNEL_URL=http://127.0.0.1:18796 \
 *   BIOGENIUS_A1_KERNEL_TOKEN=... \
 *   node_modules\\.bin\\tsx.cmd scripts/a1-kernel-proto-e2e.ts
 *
 * The script only prints turn ids, event names, codes and counts. It never
 * prints the bearer token or any prompt text.
 */
import assert from "node:assert/strict";
import { runStrictA1Turn } from "../src/lib/agent/biomni/a1-turn";
import {
  kernelA1Config,
  runKernelA1Turn,
  type KernelA1TransportConfig,
} from "../src/lib/agent/biomni/a1-kernel-transport";
import type { A1Event } from "../src/lib/agent/biomni/a1-loop";

type Frame = { event: string; data: any };
type RecordShape = {
  turnId: string;
  conversationId: string;
  status: string;
  query: string;
  history: { role: string; content: string }[];
  events: A1Event[];
  reply: string;
  error: { code?: string; message?: string; retryable?: boolean } | null;
  rounds: number;
  mode: string;
};

const HISTORY = [
  { role: "user" as const, content: "earlier question" },
  { role: "assistant" as const, content: "earlier answer" },
];

function config(): KernelA1TransportConfig {
  const resolved = kernelA1Config();
  if (!resolved) throw new Error("BIOGENIUS_A1_KERNEL_URL/TOKEN are required");
  return resolved;
}

function parseFrame(frame: string): Frame | undefined {
  let event = "message";
  const data: string[] = [];
  for (const line of frame.split(/\r?\n/)) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
  }
  if (data.length === 0) return undefined;
  return { event, data: JSON.parse(data.join("\n")) };
}

async function* sseFrames(response: Response): AsyncGenerator<Frame> {
  assert.ok(response.body, "SSE response has no body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let separator = buffer.indexOf("\n\n");
      while (separator !== -1) {
        const frame = parseFrame(buffer.slice(0, separator));
        buffer = buffer.slice(separator + 2);
        if (frame) yield frame;
        separator = buffer.indexOf("\n\n");
      }
    }
    buffer += decoder.decode();
    const trailing = parseFrame(buffer);
    if (trailing) yield trailing;
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* stream already closed */
    }
    reader.releaseLock();
  }
}

async function request(
  cfg: KernelA1TransportConfig,
  method: string,
  path: string,
  body?: unknown,
  token: string | null = cfg.token,
): Promise<{ status: number; payload: any }> {
  const headers: Record<string, string> = {};
  if (token !== null) headers.Authorization = "Bearer " + token;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(cfg.baseUrl + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let payload: any = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }
  return { status: response.status, payload };
}

async function openTurn(cfg: KernelA1TransportConfig, body: Record<string, unknown>): Promise<Response> {
  return fetch(cfg.baseUrl + "/v1/chat/a1/kernel/turn", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + cfg.token,
    },
    body: JSON.stringify(body),
  });
}

async function getRecord(cfg: KernelA1TransportConfig, turnId: string): Promise<RecordShape> {
  const result = await request(cfg, "GET", "/v1/chat/a1/kernel/turn/" + encodeURIComponent(turnId));
  assert.equal(result.status, 200, "turn record must exist for " + turnId);
  return result.payload as RecordShape;
}

async function waitRecord(
  cfg: KernelA1TransportConfig,
  turnId: string,
  expected: string,
  timeoutMs = 30_000,
): Promise<RecordShape> {
  const deadline = Date.now() + timeoutMs;
  let record = await getRecord(cfg, turnId);
  while (record.status === "running" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    record = await getRecord(cfg, turnId);
  }
  assert.equal(record.status, expected, "record status for " + turnId);
  return record;
}

async function healthz(): Promise<void> {
  const cfg = config();
  const result = await request(cfg, "GET", "/healthz", undefined, null);
  assert.equal(result.status, 200);
  assert.equal(result.payload.status, "ok");
  assert.equal(result.payload.mode, "biomni-a1-kernel");
  console.log(JSON.stringify({ section: "healthz", status: result.status, body: result.payload }));
}

async function auth(): Promise<void> {
  const cfg = config();
  const post = await request(cfg, "POST", "/v1/chat/a1/kernel/turn", { query: "auth probe" }, null);
  assert.equal(post.status, 401);
  assert.equal(post.payload.code, "unauthorized");
  const get = await request(cfg, "GET", "/v1/chat/a1/kernel/turn/unknown", undefined, null);
  assert.equal(get.status, 401);
  const del = await request(cfg, "DELETE", "/v1/chat/a1/kernel/turn/unknown", undefined, null);
  assert.equal(del.status, 401);
  console.log(JSON.stringify({ section: "auth", post: post.status, get: get.status, delete: del.status, code: post.payload.code }));
}

async function normalRaw(): Promise<void> {
  const cfg = config();
  const turnId = "proto-normal-" + Date.now();
  const response = await openTurn(cfg, {
    conversationId: "proto-normal",
    query: "What is 6 * 7?",
    history: HISTORY,
    turnId,
    timeoutSeconds: 120,
  });
  assert.equal(response.status, 200, "POST must stream SSE");
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  const frames: Frame[] = [];
  for await (const frame of sseFrames(response)) frames.push(frame);
  assert.deepEqual(frames.map((frame) => frame.event), ["a1", "a1", "a1", "a1", "a1", "reply", "done"]);
  const events = frames.filter((frame) => frame.event === "a1").map((frame) => frame.data as A1Event);
  assert.deepEqual(events.map((event) => event.type), [
    "thinking", "execute", "observation", "thinking", "solution",
  ]);
  assert.equal(events[2].type === "observation" ? events[2].text.trim() : "", "42");
  const reply = frames.find((frame) => frame.event === "reply")!.data;
  assert.equal(reply.reply, "The answer is 42.");
  const done = frames.find((frame) => frame.event === "done")!.data;
  assert.equal(done.mode, "biomni-a1-kernel");
  assert.equal(done.turnId, turnId);
  assert.equal(done.conversationId, "proto-normal");
  assert.equal(done.rounds, 2);
  assert.equal(done.reply, "The answer is 42.");
  const record = await waitRecord(cfg, turnId, "completed");
  assert.equal(record.reply, "The answer is 42.");
  assert.deepEqual(record.events.map((event) => event.type), events.map((event) => event.type));
  assert.equal(record.mode, "biomni-a1-kernel");
  console.log(JSON.stringify({
    section: "normal-raw",
    turnId,
    frames: frames.map((frame) => frame.event),
    eventTypes: events.map((event) => event.type),
    reply: reply.reply,
    done: { mode: done.mode, rounds: done.rounds, conversationId: done.conversationId },
    persistedStatus: record.status,
  }));
}

async function normalTransport(): Promise<void> {
  const cfg = config();
  const turnId = "proto-transport-" + Date.now();
  let workerCalls = 0;
  let loopModelCalls = 0;
  const streamed: A1Event[] = [];
  const usage: number[] = [];
  const result = await runStrictA1Turn({
    query: "What is 6 * 7?",
    conversationId: "proto-transport",
    history: HISTORY,
    context: { source: "a1-kernel-proto-e2e" },
    kernelTurnId: turnId,
    executor: {
      async execute() {
        workerCalls += 1;
        throw new Error("the loop worker must not be created in kernel mode");
      },
      async close() {
        /* no-op */
      },
    },
    complete: async () => {
      loopModelCalls += 1;
      throw new Error("the loop model must not run in kernel mode");
    },
    onEvent: (event) => streamed.push(event),
    onUsage: (tokens) => usage.push(tokens),
  });
  assert.equal(result.reply, "The answer is 42.");
  assert.equal(result.rounds, 2);
  assert.equal(result.totalTokens, 0);
  assert.deepEqual(usage, [0]);
  assert.deepEqual(result.events.map((event) => event.type), [
    "thinking", "execute", "observation", "thinking", "solution",
  ]);
  assert.deepEqual(streamed.map((event) => event.type), result.events.map((event) => event.type));
  assert.equal(workerCalls, 0, "kernel mode must not call the loop worker");
  assert.equal(loopModelCalls, 0, "kernel mode must not call the loop model");
  const resolved = kernelA1Config();
  assert.ok(resolved, "kernel config must resolve from env");
  const record = await waitRecord(resolved, turnId, "completed");
  assert.equal(record.reply, "The answer is 42.");
  console.log(JSON.stringify({
    section: "normal-transport",
    turnId,
    reply: result.reply,
    rounds: result.rounds,
    totalTokens: result.totalTokens,
    workerCalls,
    loopModelCalls,
    streamed: streamed.map((event) => event.type),
    persistedStatus: record.status,
    persistedEvents: record.events.map((event) => event.type),
  }));
}

async function historyRoundTrip(): Promise<void> {
  const cfg = config();
  const turnId = "proto-history-" + Date.now();
  const history = [
    { role: "user" as const, content: "my name is Ada" },
    { role: "assistant" as const, content: "noted" },
    { role: "user" as const, content: "what is 6 * 7?" },
  ];
  const response = await openTurn(cfg, {
    conversationId: "proto-history",
    query: "What is 6 * 7, given the earlier context?",
    history,
    turnId,
    timeoutSeconds: 120,
  });
  assert.equal(response.status, 200);
  const frames: Frame[] = [];
  for await (const frame of sseFrames(response)) frames.push(frame);
  assert.equal(frames.filter((frame) => frame.event === "done").length, 1);
  const record = await waitRecord(cfg, turnId, "completed");
  assert.deepEqual(record.history, history);
  assert.equal(record.query, "What is 6 * 7, given the earlier context?");
  console.log(JSON.stringify({
    section: "history",
    turnId,
    sentHistoryItems: history.length,
    persistedHistoryItems: record.history.length,
    persistedHistory: record.history,
    persistedStatus: record.status,
    note: "server echoes the POST history in the GET record; model seeding is covered by test_a1_kernel_adapter.py::test_history_is_seeded_before_the_query",
  }));
}

async function cancelThroughDelete(): Promise<void> {
  const cfg = config();
  const turnId = "proto-del-" + Date.now();
  const response = await openTurn(cfg, {
    conversationId: "proto-del",
    query: "cancel this turn",
    history: [],
    turnId,
    timeoutSeconds: 120,
  });
  assert.equal(response.status, 200);
  const frames: Frame[] = [];
  let deleted: { status: number; payload: any } | null = null;
  for await (const frame of sseFrames(response)) {
    frames.push(frame);
    if (frame.event === "a1" && (frame.data as A1Event).type === "execute" && deleted === null) {
      deleted = await request(cfg, "DELETE", "/v1/chat/a1/kernel/turn/" + encodeURIComponent(turnId));
    }
  }
  assert.ok(deleted, "DELETE was issued while the turn was running");
  assert.equal(deleted!.status, 200);
  assert.equal(deleted!.payload.turnId, turnId);
  assert.equal(deleted!.payload.cancelled, true);
  const last = frames[frames.length - 1];
  assert.equal(last.event, "error");
  assert.equal(last.data.code, "turn_cancelled");
  const record = await waitRecord(cfg, turnId, "cancelled");
  assert.equal(record.error?.code, "turn_cancelled");
  console.log(JSON.stringify({
    section: "cancel-delete",
    turnId,
    frames: frames.map((frame) => frame.event),
    framesTypes: frames.filter((frame) => frame.event === "a1").map((frame) => (frame.data as A1Event).type),
    deleteResponse: { status: deleted!.status, cancelled: deleted!.payload.cancelled, priorStatus: deleted!.payload.status },
    errorCode: last.data.code,
    persistedStatus: record.status,
    persistedError: record.error?.code,
  }));
}

async function cancelThroughAbort(): Promise<void> {
  const cfg = config();
  const turnId = "proto-abort-" + Date.now();
  const controller = new AbortController();
  const streamed: A1Event[] = [];
  let aborted = false;
  await assert.rejects(
    runKernelA1Turn({
      query: "cancel through the transport",
      conversationId: "proto-abort",
      history: [],
      turnId,
      signal: controller.signal,
      config: cfg,
      onEvent: (event) => {
        streamed.push(event);
        if (!aborted && event.type === "execute") {
          aborted = true;
          controller.abort();
        }
      },
    }),
    (error: unknown) => {
      assert.equal((error as Error).name, "AbortError");
      return true;
    },
  );
  const record = await waitRecord(cfg, turnId, "cancelled");
  assert.equal(record.error?.code, "turn_cancelled");
  console.log(JSON.stringify({
    section: "cancel-abort",
    turnId,
    aborted,
    streamed: streamed.map((event) => event.type),
    persistedStatus: record.status,
    persistedError: record.error?.code,
    note: "AbortSignal makes the transport send DELETE; the server records turn_cancelled",
  }));
}

async function timeout(): Promise<void> {
  const cfg = config();
  const turnId = "proto-timeout-" + Date.now();
  const response = await openTurn(cfg, {
    conversationId: "proto-timeout",
    query: "timeout this turn",
    history: [],
    turnId,
    timeoutSeconds: 1,
  });
  assert.equal(response.status, 200);
  const frames: Frame[] = [];
  for await (const frame of sseFrames(response)) frames.push(frame);
  assert.equal(frames[frames.length - 1].event, "error");
  assert.equal(frames[frames.length - 1].data.code, "turn_timeout");
  assert.equal(frames[frames.length - 1].data.retryable, true);
  const record = await waitRecord(cfg, turnId, "timeout");
  assert.equal(record.error?.code, "turn_timeout");
  console.log(JSON.stringify({
    section: "timeout",
    turnId,
    frames: frames.map((frame) => frame.event),
    framesTypes: frames.filter((frame) => frame.event === "a1").map((frame) => (frame.data as A1Event).type),
    errorCode: frames[frames.length - 1].data.code,
    retryable: frames[frames.length - 1].data.retryable,
    persistedStatus: record.status,
    persistedError: record.error?.code,
  }));
}

async function deleteEdges(): Promise<void> {
  const cfg = config();
  const unknown = await request(cfg, "DELETE", "/v1/chat/a1/kernel/turn/proto-never-seen");
  assert.equal(unknown.status, 404);
  assert.equal(unknown.payload.code, "kernel_turn_not_found");
  const missingQuery = await request(cfg, "POST", "/v1/chat/a1/kernel/turn", { conversationId: "c" });
  assert.equal(missingQuery.status, 422);
  assert.equal(missingQuery.payload.code, "kernel_query_invalid");
  console.log(JSON.stringify({
    section: "delete-edges",
    unknownTurn: { status: unknown.status, code: unknown.payload.code },
    invalidBody: { status: missingQuery.status, code: missingQuery.payload.code },
  }));
}

async function main(): Promise<void> {
  if (!kernelA1Config()) {
    throw new Error("BIOGENIUS_A1_KERNEL_URL/TOKEN are required");
  }
  await healthz();
  await auth();
  await normalRaw();
  await normalTransport();
  await historyRoundTrip();
  await cancelThroughDelete();
  await cancelThroughAbort();
  await timeout();
  await deleteEdges();
  console.log(JSON.stringify({ section: "summary", result: "PASS", sections: 9 }));
}

main().catch((error) => {
  console.error(JSON.stringify({ section: "FAILED", error: error instanceof Error ? error.message : String(error) }));
  process.exit(1);
});
