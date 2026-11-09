// WP7-f 真实 scheduled-chat-turn 消费方：事件消费 + 引擎入口 + 预算映射 + 失败策略。
//
// 不发起真实模型调用：每个用例都注入 fake turn runner；只有 `defaultScheduledTurnRunner`
// 会去 mint 会话并调用 runZhisheng，而测试从不使用它。
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = mkdtempSync(join(tmpdir(), "scheduled-chat-turn-"));
const dbFile = join(root, "consumer.db");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";

let prisma: typeof import("../src/lib/db").prisma;
let scheduled: typeof import("../src/lib/workflow/scheduled-task");
let runner: typeof import("../src/lib/workflow/scheduled-task-runner");
let consumer: typeof import("../src/lib/workflow/scheduled-chat-turn");

before(async () => {
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
    stdio: "pipe",
  });
  prisma = (await import("../src/lib/db")).prisma;
  scheduled = await import("../src/lib/workflow/scheduled-task");
  runner = await import("../src/lib/workflow/scheduled-task-runner");
  consumer = await import("../src/lib/workflow/scheduled-chat-turn");
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  const fs = await import("node:fs/promises");
  for (let attempt = 0; ; attempt += 1) {
    try { await fs.rm(root, { recursive: true, force: true }); break; }
    catch (error) {
      if (attempt >= 5 || (error as NodeJS.ErrnoException).code !== "EBUSY") break;
      await new Promise((done) => setTimeout(done, 100));
    }
  }
});

beforeEach(async () => {
  await prisma.agentRunEvent.deleteMany({});
  await prisma.agentRun.deleteMany({});
  await prisma.message.deleteMany({});
  await prisma.conversation.deleteMany({});
  await prisma.scheduledTask.deleteMany({});
  await prisma.project.deleteMany({});
  await prisma.user.deleteMany({});
});

let seq = 0;

async function seedTask(budgetFen = 120) {
  seq += 1;
  const userId = `turn-user-${seq}`;
  await prisma.user.create({
    data: { id: userId, nickname: userId, orgName: "turn", phone: `1380000${String(seq).padStart(4, "0")}` },
  });
  const task = await prisma.scheduledTask.create({
    data: {
      userId,
      prompt: "每天汇总昨天的任务",
      intervalMinutes: 60,
      nextRunAt: new Date(Date.now() - 60_000),
      budgetFen,
    },
  });
  return { userId, task };
}

/** Run one executor tick so the carrier + conversation + message are real. */
async function enqueueOccurrence(taskId: string) {
  const summary = await runner.runScheduledTasks({ enabled: true, now: new Date() });
  const executed = summary.executed.find((row) => row.taskId === taskId);
  assert.ok(executed && executed.outcome === "executed", "tick must enqueue the carrier");
  return executed.runId;
}

async function eventsOf(runId: string) {
  return prisma.agentRunEvent.findMany({ where: { runId }, orderBy: { seq: "asc" }, select: { type: true, payloadJson: true } });
}

function eventOf(events: Array<{ type: string; payloadJson: string }>, type: string) {
  const row = events.find((event) => event.type === type);
  return row ? (JSON.parse(row.payloadJson) as Record<string, unknown>) : null;
}

describe("scheduled turn budget mapping", () => {
  it("maps budgetFen onto the existing per-turn ceiling, never widening it", () => {
    assert.equal(consumer.scheduledTurnBudgetCap(0, {}), null, "0 keeps the account default");
    assert.equal(consumer.scheduledTurnBudgetCap(-5, {}), null);
    assert.equal(consumer.scheduledTurnBudgetCap(1.5, {}), null);
    assert.equal(consumer.scheduledTurnBudgetCap(120, {}), 120);
    assert.equal(consumer.scheduledTurnBudgetCap(500_000, {}), 20_000, "bounded by the code default");
    const env = { BIOGENIUS_A1_TURN_COST_LIMIT_FEN: "500" } as NodeJS.ProcessEnv;
    assert.equal(consumer.scheduledTurnBudgetCap(120, env), 120);
    assert.equal(consumer.scheduledTurnBudgetCap(900, env), 500, "a task budget cannot raise the deployment cap");
  });

  it("scopes the env cap for exactly one turn and restores it", async () => {
    const env: NodeJS.ProcessEnv = { BIOGENIUS_A1_TURN_COST_LIMIT_FEN: "20000" };
    let seen: string | undefined;
    await consumer.withScheduledTurnBudgetCap(120, async () => {
      seen = env.BIOGENIUS_A1_TURN_COST_LIMIT_FEN;
    }, env);
    assert.equal(seen, "120");
    assert.equal(env.BIOGENIUS_A1_TURN_COST_LIMIT_FEN, "20000");
    let called = false;
    await consumer.withScheduledTurnBudgetCap(0, async () => { called = true; }, env);
    assert.equal(called, true);
  });
});

describe("pending occurrence discovery", () => {
  it("finds only our carrier engineVersion and ignores other runs", async () => {
    const { task } = await seedTask();
    await enqueueOccurrence(task.id);
    await prisma.agentRun.create({
      data: {
        userId: task.userId,
        projectId: (await prisma.project.findFirstOrThrow({ where: { userId: task.userId } })).id,
        status: "waiting_for_approval",
        engineVersion: "some-other-engine",
        idempotencyKey: "other-run",
        inputHash: "a".repeat(64),
        budgetJson: JSON.stringify({ maxCostFen: 0 }),
      },
    });
    const pending = await consumer.findPendingScheduledTurns({});
    assert.equal(pending.length, 1);
    assert.equal(pending[0].taskId, task.id);
    assert.equal(pending[0].budgetFen, 120);
  });

  it("dry run reads pending occurrences but does not claim or run them", async () => {
    const { task } = await seedTask();
    const carrierRunId = await enqueueOccurrence(task.id);
    const summary = await consumer.consumeScheduledChatTurns({ enabled: false });
    assert.equal(summary.dryRun, true);
    assert.equal(summary.considered, 1);
    const carrier = await prisma.agentRun.findUniqueOrThrow({ where: { id: carrierRunId } });
    assert.equal(carrier.status, "waiting_for_approval");
    assert.equal(await prisma.agentRunEvent.count({ where: { runId: carrierRunId, type: consumer.SCHEDULED_TURN_STARTED_EVENT } }), 0);
  });
});

describe("consumption", () => {
  it("runs one real turn through the injected runner and marks the occurrence consumed", async () => {
    const { userId, task } = await seedTask();
    const carrierRunId = await enqueueOccurrence(task.id);
    const calls: unknown[] = [];
    const fakeRunner: consumer.ScheduledTurnRunner = async (input) => {
      calls.push(input);
      return { ok: true, conversationId: input.conversationId, engineRunId: "engine-run-1", replyChars: 42 };
    };
    const summary = await consumer.consumeScheduledChatTurns({ enabled: true, runner: fakeRunner });
    assert.equal(summary.consumed.length, 1);
    assert.equal(summary.failed.length, 0);
    assert.equal(calls.length, 1);
    const call = calls[0] as consumer.ScheduledTurnInput;
    assert.equal(call.taskId, task.id);
    assert.equal(call.userId, userId);
    assert.equal(call.budgetFen, 120);
    assert.ok(call.prompt.length > 0);
    assert.ok(call.conversationId.length > 0);

    const carrier = await prisma.agentRun.findUniqueOrThrow({ where: { id: carrierRunId } });
    assert.equal(carrier.status, "completed");
    assert.equal(carrier.errorCode, null);
    assert.equal(carrier.workerLeaseToken, null);
    const events = await eventsOf(carrierRunId);
    assert.deepEqual(events.map((event) => event.type), [
      scheduled.SCHEDULED_ENQUEUED_EVENT,
      consumer.SCHEDULED_TURN_STARTED_EVENT,
      consumer.SCHEDULED_CONSUMED_EVENT,
    ]);
    const consumed = eventOf(events, consumer.SCHEDULED_CONSUMED_EVENT);
    assert.equal(consumed?.engineRunId, "engine-run-1");
    assert.equal(consumed?.budgetFen, 120);
    assert.equal(consumed?.budgetCapFen, 120);
    const after = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
    assert.equal(after.failureCount, 0);
    assert.equal(after.status, "active");
  });

  it("resets the turn-level failure streak on a successful turn", async () => {
    const { task } = await seedTask();
    await prisma.scheduledTask.update({ where: { id: task.id }, data: { failureCount: 3 } });
    await enqueueOccurrence(task.id);
    const fakeRunner: consumer.ScheduledTurnRunner = async (input) => ({
      ok: true, conversationId: input.conversationId, engineRunId: "engine-run-reset", replyChars: 5,
    });
    const summary = await consumer.consumeScheduledChatTurns({ enabled: true, runner: fakeRunner });
    assert.equal(summary.consumed.length, 1);
    const after = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
    assert.equal(after.failureCount, 0);
    assert.equal(after.status, "active");
  });

  it("is idempotent: a second consumer tick does not run the turn again", async () => {
    const { task } = await seedTask();
    await enqueueOccurrence(task.id);
    let calls = 0;
    const fakeRunner: consumer.ScheduledTurnRunner = async (input) => {
      calls += 1;
      return { ok: true, conversationId: input.conversationId, engineRunId: null, replyChars: 1 };
    };
    await consumer.consumeScheduledChatTurns({ enabled: true, runner: fakeRunner });
    const second = await consumer.consumeScheduledChatTurns({ enabled: true, runner: fakeRunner });
    assert.equal(calls, 1);
    assert.equal(second.considered, 0);
    assert.equal(await prisma.agentRunEvent.count({ where: { type: consumer.SCHEDULED_CONSUMED_EVENT } }), 1);
  });

  it("concurrent consumers claim one occurrence exactly once", async () => {
    const { task } = await seedTask();
    await enqueueOccurrence(task.id);
    let calls = 0;
    const fakeRunner: consumer.ScheduledTurnRunner = async (input) => {
      calls += 1;
      await new Promise((done) => setTimeout(done, 25));
      return { ok: true, conversationId: input.conversationId, engineRunId: null, replyChars: 1 };
    };
    const [a, b] = await Promise.all([
      consumer.consumeScheduledChatTurns({ enabled: true, runner: fakeRunner }),
      consumer.consumeScheduledChatTurns({ enabled: true, runner: fakeRunner }),
    ]);
    assert.equal(calls, 1);
    assert.equal(a.consumed.length + b.consumed.length, 1);
    assert.equal(await prisma.agentRunEvent.count({ where: { type: consumer.SCHEDULED_CONSUMED_EVENT } }), 1);
  });

  it("applies the task budget inside the turn and fails a budget-refused turn", async () => {
    const { task } = await seedTask(120);
    const carrierRunId = await enqueueOccurrence(task.id);
    let envInside: string | undefined;
    const fakeRunner: consumer.ScheduledTurnRunner = async () => {
      envInside = process.env.BIOGENIUS_A1_TURN_COST_LIMIT_FEN;
      return { ok: false, code: "scheduled_budget_exceeded", message: "单回合费用超出上限" };
    };
    const summary = await consumer.consumeScheduledChatTurns({ enabled: true, runner: fakeRunner });
    assert.equal(summary.failed.length, 1);
    assert.equal(envInside, "120", "task budget becomes the existing turn-cost cap for this turn");
    assert.equal(process.env.BIOGENIUS_A1_TURN_COST_LIMIT_FEN, undefined, "the cap is restored");
    const carrier = await prisma.agentRun.findUniqueOrThrow({ where: { id: carrierRunId } });
    assert.equal(carrier.status, "failed");
    assert.equal(carrier.errorCode, "scheduled_budget_exceeded");
    assert.equal(carrier.workerLeaseToken, null);
    const failed = eventOf(await eventsOf(carrierRunId), consumer.SCHEDULED_TURN_FAILED_EVENT);
    assert.equal(failed?.code, "scheduled_budget_exceeded");
    assert.equal(failed?.budgetCapFen, 120);
    const after = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
    assert.equal(after.failureCount, 1);
    assert.equal(after.status, "active");
  });

  it("counts a thrown engine error and disables the task after five consecutive failures", async () => {
    const { task } = await seedTask();
    const failing: consumer.ScheduledTurnRunner = async () => {
      throw new Error("engine exploded");
    };
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await enqueueOccurrence(task.id);
      const summary = await consumer.consumeScheduledChatTurns({ enabled: true, runner: failing });
      assert.equal(summary.failed.length, 1);
      const row = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
      assert.equal(row.failureCount, attempt);
      if (attempt < 5) {
        await prisma.scheduledTask.update({
          where: { id: task.id },
          data: { nextRunAt: new Date(Date.now() - 60_000), leaseToken: null, leaseUntil: null, status: "active" },
        });
      }
    }
    const disabled = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
    assert.equal(disabled.status, "disabled");
  });

  it("fails an expired in-flight carrier as outcome unknown without re-running the turn", async () => {
    const { task } = await seedTask();
    const carrierRunId = await enqueueOccurrence(task.id);
    // Simulate a consumer that appended "started" then died.
    await prisma.agentRun.update({ where: { id: carrierRunId }, data: {
      status: "running",
      workerLeaseToken: "dead-consumer",
      workerLeaseUntil: new Date(Date.now() - 60_000),
    } });
    await prisma.agentRunEvent.create({ data: {
      id: "started-event", runId: carrierRunId, seq: 2, type: consumer.SCHEDULED_TURN_STARTED_EVENT,
      payloadJson: JSON.stringify({ taskId: task.id, scheduledFor: new Date().toISOString(), budgetFen: 120 }),
    } });
    let calls = 0;
    const fakeRunner: consumer.ScheduledTurnRunner = async () => {
      calls += 1;
      return { ok: true, conversationId: "x", engineRunId: null, replyChars: 0 };
    };
    const summary = await consumer.consumeScheduledChatTurns({ enabled: true, runner: fakeRunner });
    assert.equal(calls, 0, "an unknown outcome is never re-run (double charge guard)");
    assert.equal(summary.failed.length, 1);
    const carrier = await prisma.agentRun.findUniqueOrThrow({ where: { id: carrierRunId } });
    assert.equal(carrier.status, "failed");
    assert.equal(carrier.errorCode, "scheduled_turn_outcome_unknown");
    const after = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
    assert.equal(after.failureCount, 1);
  });

  it("skips occurrences whose task row no longer exists", async () => {
    const { task } = await seedTask();
    await enqueueOccurrence(task.id);
    await prisma.scheduledTask.delete({ where: { id: task.id } });
    const summary = await consumer.consumeScheduledChatTurns({ enabled: true });
    assert.equal(summary.considered, 0);
    assert.equal(await prisma.agentRunEvent.count({ where: { type: consumer.SCHEDULED_CONSUMED_EVENT } }), 0);
  });
});
