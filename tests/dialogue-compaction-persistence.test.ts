import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PrismaClient } from "@prisma/client";

type Audit = Record<string, unknown> & { round: number; beforeSha256: string };
type StoredPayload = { contextCompactionPolicy: Record<string, unknown>; contextCompactionEvents: Audit[] };
let client: PrismaClient;
let engineClient: PrismaClient;
let runZhisheng: typeof import("../src/lib/agent/engine").runZhisheng;
let dbDir = "";
let originalEnv: NodeJS.ProcessEnv;
let originalFetch: typeof fetch;
let rejectSecondAudit = false;
let rejectedWrites = 0;
const apiKey = "synthetic-compaction-private-key";
const endpoint = "https://synthetic-model.invalid/v1";
const auditKeys = ["version", "measurement", "maxInputUtf8Bytes", "beforeUtf8Bytes", "afterUtf8Bytes", "beforeSha256", "afterSha256", "messageCount", "omittedMessageCount", "omittedSourceSha256", "policySha256", "round"].sort();

function checkAudit(payload: StoredPayload, count: number, secrets: string[]) {
  assert.deepEqual(Object.keys(payload.contextCompactionPolicy).sort(), ["enabled", "maxInputUtf8Bytes", "measurement", "providerBodyMeasurementRequired", "strategy", "version"].sort());
  assert.equal(payload.contextCompactionPolicy.enabled, true);
  assert.equal(payload.contextCompactionEvents.length, count);
  for (const [round, event] of payload.contextCompactionEvents.entries()) {
    assert.deepEqual(Object.keys(event).sort(), auditKeys);
    assert.equal(event.round, round);
    assert.equal(event.measurement, "provider_request_body_utf8_bytes");
    for (const key of ["beforeSha256", "afterSha256", "policySha256"]) assert.match(String(event[key]), /^[a-f0-9]{64}$/);
    for (const value of secrets) assert.ok(!JSON.stringify(event).includes(value), `audit must not contain ${value}`);
  }
}
function response(message: object) {
  return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", ...message } }], usage: { total_tokens: 10 } }), { status: 200 });
}
function firstRound() {
  return response({ content: null, tool_calls: [{ id: "synthetic-tool-call", type: "function", function: { name: "synthetic_unavailable_tool", arguments: JSON.stringify({ detail: "tool-argument-secret-marker" }) } }] });
}
async function userAndConversation(id: string, phone: string) {
  await client.user.create({ data: { id, nickname: id, orgName: "fixture", phone, wallet: { create: { availableFen: 20000, frozenFen: 0 } } } });
  const project = await client.project.create({ data: { userId: id, name: "fixture" } });
  return client.conversation.create({ data: { userId: id, projectId: project.id } });
}
async function userMessage(conversationId: string, query: string) {
  return client.message.findFirstOrThrow({ where: { conversationId, role: "user", content: query } });
}

before(async () => {
  originalEnv = { ...process.env };
  originalFetch = globalThis.fetch;
  dbDir = mkdtempSync(join(tmpdir(), "biogenius-compaction-test-"));
  const dbPath = join(dbDir, "isolated.db").replace(/\\/g, "/");
  writeFileSync(dbPath, "");
  for (const key of Object.keys(process.env)) if (/^(BIOMNI_|LLM_|DEEPSEEK_|ANTHROPIC_|OPENAI_)/.test(key)) delete process.env[key];
  Object.assign(process.env, {
    DATABASE_URL: `file:${dbPath}`, BIOGENIUS_TEST_MODE: "1", BIOGENIUS_CHAT_LLM: "1", NODE_ENV: "test",
    BIOMNI_SOURCE: "Custom", BIOMNI_LLM: "synthetic-compaction-model", BIOMNI_CUSTOM_BASE_URL: endpoint, BIOMNI_CUSTOM_API_KEY: apiKey,
    BIOMNI_CONTEXT_COMPACTION_ENABLED: "true", BIOMNI_CONTEXT_MAX_INPUT_UTF8_BYTES: "1000000",
  });
  globalThis.fetch = (async () => { throw new Error("unexpected external request"); }) as typeof fetch;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules", "prisma", "build", "index.js"), "db", "push", "--skip-generate", "--accept-data-loss"], { env: process.env, stdio: "pipe" });
  const prismaModule = await import("@prisma/client");
  client = new prismaModule.PrismaClient();
  ({ prisma: engineClient } = await import("../src/lib/db"));
  ({ runZhisheng } = await import("../src/lib/agent/engine"));
  engineClient.$use(async (params, next) => {
    if (rejectSecondAudit && params.model === "Message" && params.action === "update" && typeof params.args?.data?.payload === "string") {
      const payload = JSON.parse(params.args.data.payload) as StoredPayload;
      if (payload.contextCompactionEvents?.length === 2) { rejectedWrites++; throw new Error("synthetic second audit write failure"); }
    }
    return next(params);
  });
});

after(async () => {
  rejectSecondAudit = false;
  globalThis.fetch = originalFetch;
  if (client) await client.$disconnect();
  if (engineClient && engineClient !== client) await engineClient.$disconnect();
  process.env = originalEnv;
  if (dbDir) {
    for (const name of ["isolated.db", "isolated.db-journal", "isolated.db-wal", "isolated.db-shm"]) rmSync(join(dbDir, name), { force: true });
    rmdirSync(dbDir);
  }
});

it("persists each round's allowlisted audit on the initiating user message before dispatch", async () => {
  const conversation = await userAndConversation("u-compaction-rounds", "13900000801");
  const query = "Explain research concept audit-secret-marker";
  const snapshots: Array<{ id: string; payload: StoredPayload }> = [];
  globalThis.fetch = (async () => {
    const message = await userMessage(conversation.id, query);
    snapshots.push({ id: message.id, payload: JSON.parse(message.payload) });
    return snapshots.length === 1 ? firstRound() : response({ content: "Synthetic reply-secret-marker" });
  }) as typeof fetch;
  await runZhisheng({ userId: "u-compaction-rounds", conversationId: conversation.id, query });
  assert.equal(snapshots.length, 2);
  assert.equal(snapshots[0].id, snapshots[1].id);
  for (const [i, snapshot] of snapshots.entries()) checkAudit(snapshot.payload, i + 1, [query, apiKey, endpoint, "Authorization", "tool-argument-secret-marker"]);
  assert.deepEqual(snapshots[1].payload.contextCompactionEvents[0], snapshots[0].payload.contextCompactionEvents[0]);
  const stored = await userMessage(conversation.id, query);
  assert.deepEqual(JSON.parse(stored.payload).contextCompactionEvents, snapshots[1].payload.contextCompactionEvents);
});

it("does not dispatch round two when its audit database write fails", async () => {
  const conversation = await userAndConversation("u-compaction-failure", "13900000802");
  const query = "Explain the failure case";
  let requests = 0;
  rejectedWrites = 0;
  rejectSecondAudit = true;
  globalThis.fetch = (async () => { requests++; return firstRound(); }) as typeof fetch;
  try {
    await runZhisheng({ userId: "u-compaction-failure", conversationId: conversation.id, query });
    assert.equal(rejectedWrites, 1, "the second audit write was actually interrupted");
    assert.equal(requests, 1, "only the first round was dispatched");
    const stored = await userMessage(conversation.id, query);
    checkAudit(JSON.parse(stored.payload), 1, [query, apiKey, endpoint, "Authorization", "tool-argument-secret-marker"]);
  } finally { rejectSecondAudit = false; }
});

it("does not mix audits between concurrent turns in one conversation", async () => {
  const conversation = await userAndConversation("u-compaction-concurrent", "13900000803");
  const firstQuery = "Explain alpha private-conversation-marker";
  const secondQuery = "Explain beta private-conversation-marker";
  let entered!: () => void, release!: () => void;
  const enteredFirst = new Promise<void>(resolve => { entered = resolve; });
  const releaseFirst = new Promise<void>(resolve => { release = resolve; });
  const observed = new Map<string, Array<{ id: string; payload: StoredPayload }>>();
  const abort = new AbortController();
  let first: Promise<unknown> | undefined;
  globalThis.fetch = (async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const query = body.messages.filter((message: { role: string }) => message.role === "user").at(-1).content as string;
    const message = await userMessage(conversation.id, query);
    const rounds = observed.get(query) ?? [];
    rounds.push({ id: message.id, payload: JSON.parse(message.payload) });
    observed.set(query, rounds);
    if (query === firstQuery && rounds.length === 1) { entered(); await releaseFirst; return firstRound(); }
    return response({ content: "Synthetic reply" });
  }) as typeof fetch;
  try {
    first = runZhisheng({ userId: "u-compaction-concurrent", conversationId: conversation.id, query: firstQuery, signal: abort.signal });
    void first.catch(() => undefined);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try { await Promise.race([enteredFirst, new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error("first request not reached")), 15000); })]); }
    finally { if (timeout) clearTimeout(timeout); }
    await runZhisheng({ userId: "u-compaction-concurrent", conversationId: conversation.id, query: secondQuery, signal: abort.signal });
    release();
    await first;
    assert.equal(observed.size, 2);
    const firstEvents = observed.get(firstQuery)!;
    const secondEvents = observed.get(secondQuery)!;
    assert.equal(firstEvents.length, 2);
    assert.equal(secondEvents.length, 1);
    assert.equal(firstEvents[0].id, firstEvents[1].id);
    assert.notEqual(firstEvents[0].id, secondEvents[0].id);
    for (const [index, item] of firstEvents.entries()) checkAudit(item.payload, index + 1, [firstQuery, secondQuery, apiKey, endpoint, "Authorization"]);
    checkAudit(secondEvents[0].payload, 1, [firstQuery, secondQuery, apiKey, endpoint, "Authorization"]);
    assert.notEqual(firstEvents[0].payload.contextCompactionEvents[0].beforeSha256, secondEvents[0].payload.contextCompactionEvents[0].beforeSha256);
    for (const [query, events] of observed) {
      const last = events.at(-1)!;
      const persisted = await userMessage(conversation.id, query);
      assert.equal(persisted.id, last.id);
      assert.deepEqual(JSON.parse(persisted.payload).contextCompactionEvents, last.payload.contextCompactionEvents);
    }
  } finally {
    abort.abort(); release();
    if (first) await first.catch(() => undefined);
  }
});
