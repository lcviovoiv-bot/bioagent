/**
 * Live smoke for the flag-gated upstream A1 kernel route.
 *
 * Usage (server already running):
 *   BIOGENIUS_A1_KERNEL=upstream \
 *   BIOGENIUS_A1_KERNEL_URL=http://127.0.0.1:18794 \
 *   BIOGENIUS_A1_KERNEL_TOKEN=... \
 *   tsx scripts/a1-kernel-live-smoke.ts normal
 *
 * Modes:
 *   normal  - runStrictA1Turn through the TS transport; records a1/reply/done.
 *   cancel  - runKernelA1Turn with a caller AbortSignal; verifies DELETE/record.
 *   timeout - raw POST with timeoutSeconds=1; verifies turn_timeout/record.
 */
import assert from "node:assert/strict";
import { runStrictA1Turn } from "../src/lib/agent/biomni/a1-turn";
import {
  KernelA1Error,
  kernelA1Config,
  runKernelA1Turn,
  type KernelA1TransportConfig,
} from "../src/lib/agent/biomni/a1-kernel-transport";
import type { A1Event } from "../src/lib/agent/biomni/a1-loop";

type Mode = "normal" | "cancel" | "timeout";
type RecordShape = {
  turnId: string;
  status: string;
  reply: string;
  events: A1Event[];
  error: { code?: string; message?: string; retryable?: boolean } | null;
};

function config(): KernelA1TransportConfig {
  const resolved = kernelA1Config();
  if (!resolved) throw new Error("BIOGENIUS_A1_KERNEL_URL/TOKEN are required");
  return resolved;
}

async function getRecord(baseUrl: string, token: string, turnId: string): Promise<RecordShape> {
  const response = await fetch(baseUrl + "/v1/chat/a1/kernel/turn/" + encodeURIComponent(turnId), {
    headers: { Authorization: "Bearer " + token },
  });
  assert.equal(response.status, 200, "turn record must exist");
  return (await response.json()) as RecordShape;
}

async function waitRecord(
  baseUrl: string,
  token: string,
  turnId: string,
  expected: string,
  timeoutMs = 10_000,
): Promise<RecordShape> {
  const deadline = Date.now() + timeoutMs;
  let record = await getRecord(baseUrl, token, turnId);
  while (record.status === "running" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    record = await getRecord(baseUrl, token, turnId);
  }
  assert.equal(record.status, expected, "record status after " + expected);
  return record;
}

function parseSse(text: string): Array<{ event: string; data: any }> {
  const frames: Array<{ event: string; data: any }> = [];
  for (const part of text.split("\n\n")) {
    if (!part.trim()) continue;
    let event = "message";
    const data: string[] = [];
    for (const line of part.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    }
    if (data.length) frames.push({ event, data: JSON.parse(data.join("\n")) });
  }
  return frames;
}

async function normal(): Promise<void> {
  const cfg = config();
  const turnId = "live-normal-" + Date.now();
  let workerCalls = 0;
  const streamed: A1Event[] = [];
  const result = await runStrictA1Turn({
    query: "What is 6 * 7?",
    conversationId: "live-normal",
    history: [{ role: "user", content: "earlier question" }],
    context: { source: "live-smoke" },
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
      throw new Error("the loop model must not run in kernel mode");
    },
    onEvent: (event) => streamed.push(event),
  });
  assert.equal(result.reply, "The answer is 42.");
  assert.deepEqual(result.events.map((event) => event.type), [
    "thinking", "execute", "observation", "thinking", "solution",
  ]);
  assert.equal(streamed.length, result.events.length);
  assert.equal(workerCalls, 0);
  assert.equal(result.totalTokens, 0);
  const record = await waitRecord(cfg.baseUrl, cfg.token, turnId, "completed");
  assert.equal(record.reply, "The answer is 42.");
  console.log(JSON.stringify({
    mode: "normal",
    turnId,
    reply: result.reply,
    rounds: result.rounds,
    totalTokens: result.totalTokens,
    workerCalls,
    streamed: streamed.map((event) => event.type),
    persistedStatus: record.status,
    persistedEvents: record.events.map((event) => event.type),
  }));
}

async function cancel(): Promise<void> {
  const cfg = config();
  const turnId = "live-cancel-" + Date.now();
  const controller = new AbortController();
  let aborted = false;
  const streamed: A1Event[] = [];
  let errorName = "";
  try {
    await runKernelA1Turn({
      query: "cancel this turn",
      conversationId: "live-cancel",
      history: [],
      turnId,
      signal: controller.signal,
      onEvent: (event) => {
        streamed.push(event);
        if (!aborted && event.type === "execute") {
          aborted = true;
          controller.abort();
        }
      },
    });
    throw new Error("the canceled turn unexpectedly resolved");
  } catch (error) {
    errorName = error instanceof Error ? error.name : "unknown";
    assert.equal(errorName, "AbortError");
  }
  const record = await waitRecord(cfg.baseUrl, cfg.token, turnId, "cancelled", 12_000);
  assert.equal(record.error?.code, "turn_cancelled");
  console.log(JSON.stringify({
    mode: "cancel",
    turnId,
    aborted,
    errorName,
    streamed: streamed.map((event) => event.type),
    persistedStatus: record.status,
    persistedError: record.error?.code,
  }));
}

async function timeout(): Promise<void> {
  const cfg = config();
  const turnId = "live-timeout-" + Date.now();
  const response = await fetch(cfg.baseUrl + "/v1/chat/a1/kernel/turn", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + cfg.token,
    },
    body: JSON.stringify({
      conversationId: "live-timeout",
      query: "timeout this turn",
      history: [],
      turnId,
      timeoutSeconds: 1,
    }),
  });
  assert.equal(response.status, 200);
  const frames = parseSse(await response.text());
  const errorFrame = frames.find((entry) => entry.event === "error");
  assert.ok(errorFrame, "timeout turn must end with an error frame");
  assert.equal(errorFrame.data.code, "turn_timeout");
  const record = await waitRecord(cfg.baseUrl, cfg.token, turnId, "timeout", 12_000);
  assert.equal(record.error?.code, "turn_timeout");
  console.log(JSON.stringify({
    mode: "timeout",
    turnId,
    frames: frames.map((entry) => entry.event),
    errorCode: errorFrame.data.code,
    persistedStatus: record.status,
    persistedError: record.error?.code,
  }));
}

async function main(): Promise<void> {
  const mode = (process.argv[2] ?? "normal") as Mode;
  if (mode === "normal") await normal();
  else if (mode === "cancel") await cancel();
  else if (mode === "timeout") await timeout();
  else throw new Error("mode must be normal, cancel or timeout");
}

main().catch((error) => {
  console.error(error instanceof KernelA1Error ? error.code + ": " + error.message : error);
  process.exit(1);
});
