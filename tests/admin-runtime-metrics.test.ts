import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { loadAgentRunQueueMetrics, invocationDurationMs } from "../src/lib/ops/biomni/runtime-metrics";
import { loadBioAgentAdminConsole } from "../src/lib/ops/biomni/console-data";
import type { ConsoleQuery } from "../src/lib/ops/biomni/console-types";

const directory = mkdtempSync(join(tmpdir(), "admin-runtime-"));
const url = `file:${join(directory, "runtime.db").replaceAll("\\", "/")}`;
const db = new PrismaClient({ datasources: { db: { url } } });
const now = new Date("2026-10-28T00:00:00Z");
const query: ConsoleQuery = { section: "queue", q: "", status: "", days: 7, skip: 0, take: 25 };
before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const raw = new DatabaseSync(join(directory, "runtime.db"));
  raw.exec("PRAGMA user_version=0"); raw.close();
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  for (const [id, status, lease, cancel] of [
    ["queued", "queued", null, null], ["expired", "running", now, now],
    ["unleased", "running", null, null], ["future", "running", new Date(now.getTime() + 1), null],
    ["finished", "completed", now, now],
  ] as const) await db.agentRun.create({ data: { id, status, engineVersion: "test-engine", userId: "PRIVATE_USER", projectId: "PRIVATE_PROJECT", idempotencyKey: id, inputHash: "PRIVATE_HASH", workerLeaseToken: "PRIVATE_TOKEN", workerLeaseUntil: lease, cancelRequestedAt: cancel, createdAt: new Date(now.getTime() - 5000) } });
});
after(async () => { await db.$disconnect(); rmSync(directory, { recursive: true, force: true }); });
const metricMap = (metrics: Awaited<ReturnType<typeof loadAgentRunQueueMetrics>>) => Object.fromEntries(metrics.map(m => [m.label, m.value]));
test("real persisted runs count null/boundary leases and exclude terminal states", async () => {
  const values = metricMap(await loadAgentRunQueueMetrics(db, query, now));
  assert.equal(values["匹配 AgentRun"], 4);
  assert.equal(values["AgentRun 过期运行租约"], 1);
  assert.equal(values["AgentRun 待取消"], 1);
  assert.equal(values["AgentRun 最早未启动排队年龄（秒）"], 5);
});
test("search and status scope every metric consistently", async () => {
  const values = metricMap(await loadAgentRunQueueMetrics(db, { ...query, q: "expired", status: "queued" }, now));
  assert.equal(values["匹配 AgentRun"], 0);
  assert.equal(values["AgentRun 过期运行租约"], 0);
  assert.equal(values["AgentRun 最早未启动排队年龄（秒）"], null);
  const terminal = metricMap(await loadAgentRunQueueMetrics(db, { ...query, status: "completed" }, now));
  assert.equal(terminal["匹配 AgentRun"], 1);
  assert.equal(terminal["AgentRun 待取消"], 0);
});
test("console exposes independent real run counts without private data", async () => {
  const result = await loadBioAgentAdminConsole(db, query);
  assert.equal(result.total, 0); // Job table is empty: never pretend AgentRun is a Job.
  assert.equal(metricMap(result.metrics)["匹配 AgentRun"], 4);
  assert.match(result.notice!, /不能相加/);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_/);
});
test("tool duration stays unknown for absent or invalid end times", async () => {
  assert.equal(invocationDurationMs(now, null), null);
  assert.equal(invocationDurationMs(now, new Date(now.getTime() - 1)), null);
  assert.equal(invocationDurationMs(now, now), 0);
  await db.agentToolInvocation.create({ data: { id: "tool", runId: "expired", callId: "call", toolName: "test.tool", argsDigest: "PRIVATE_ARGS", resultJson: "PRIVATE_RESULT", startedAt: now, endedAt: new Date(now.getTime() + 1234) } });
  const result = await loadBioAgentAdminConsole(db, { ...query, section: "tool-calls" });
  assert.equal(result.rows[0].durationMs, 1234);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_/);
});
