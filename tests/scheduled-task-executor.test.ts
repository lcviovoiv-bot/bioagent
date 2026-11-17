// WP7-f 定时任务执行器：租约、批次、预算映射、失败策略、加性迁移。
//
// 用真实 SQLite 文件验证（不是 mock）：先 db push 出当前 schema，再退回"生产旧库"
// （去掉 lease 列），用加性 SQL 补列，然后让 Prisma client 在这张旧表上真实读写
// leaseUntil（Prisma 的 SQLite DateTime 是整数存储，DATETIME 亲和性必须兼容）。
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = mkdtempSync(join(tmpdir(), "scheduled-task-executor-"));
const dbFile = join(root, "scheduler.db");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";

const bash = process.env.BIOGENIUS_TEST_BASH
  ?? (process.platform === "win32"
    ? [join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe")].find(existsSync) ?? "bash"
    : "bash");

let prisma: typeof import("../src/lib/db").prisma;
let scheduled: typeof import("../src/lib/workflow/scheduled-task");
let runner: typeof import("../src/lib/workflow/scheduled-task-runner");
let additive: typeof import("../src/lib/sqlite-additive");

let additiveReport: Awaited<ReturnType<typeof additive.applyAdditiveSqliteColumns>> = [];

function bashPath(path: string): string {
  if (process.platform !== "win32") return path;
  const drive = /^([a-z]):[\\/](.*)$/i.exec(path);
  return drive ? `/${drive[1]?.toLowerCase()}/${drive[2]?.replaceAll("\\", "/")}` : path;
}

before(async () => {
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
    stdio: "pipe",
  });
  // 旧库：已上线 ScheduledTask，但没有 lease 列。
  const legacy = new DatabaseSync(dbFile);
  try {
    legacy.exec('ALTER TABLE "ScheduledTask" DROP COLUMN "leaseToken";');
    legacy.exec('ALTER TABLE "ScheduledTask" DROP COLUMN "leaseUntil";');
  } finally {
    legacy.close();
  }
  additive = await import("../src/lib/sqlite-additive");
  const probe = new DatabaseSync(dbFile);
  try {
    additiveReport = await additive.applyAdditiveSqliteColumns({
      async query(sql: string) {
        return probe.prepare(sql).all();
      },
      async execute(sql: string) {
        probe.exec(sql);
      },
    });
  } finally {
    probe.close();
  }
  prisma = (await import("../src/lib/db")).prisma;
  scheduled = await import("../src/lib/workflow/scheduled-task");
  runner = await import("../src/lib/workflow/scheduled-task-runner");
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

async function seedUser() {
  seq += 1;
  const userId = `sched-user-${seq}`;
  await prisma.user.create({
    data: { id: userId, nickname: userId, orgName: "sched", phone: `1370000${String(seq).padStart(4, "0")}` },
  });
  return userId;
}

async function seedTask(userId: string, overrides: Record<string, unknown> = {}) {
  const now = new Date();
  return prisma.scheduledTask.create({
    data: {
      userId,
      prompt: "每天汇总昨天的任务",
      intervalMinutes: 60,
      nextRunAt: new Date(now.getTime() - 60_000),
      budgetFen: 120,
      ...overrides,
    },
  });
}

describe("WP7-f additive lease columns", () => {
  it("adds leaseToken and leaseUntil to a legacy ScheduledTask table", () => {
    const leaseToken = additiveReport.find((row) => row.table === "ScheduledTask" && row.column === "leaseToken");
    const leaseUntil = additiveReport.find((row) => row.table === "ScheduledTask" && row.column === "leaseUntil");
    assert.equal(leaseToken?.action, "added");
    assert.equal(leaseUntil?.action, "added");
    const db = new DatabaseSync(dbFile);
    try {
      const columns = db.prepare(`SELECT name, type, "notnull" AS nn FROM pragma_table_info('ScheduledTask')`).all() as Array<{ name: string; type: string; nn: number }>;
      assert.equal(columns.find((column) => column.name === "leaseToken")?.nn, 0, "lease columns must be nullable");
      assert.equal(columns.find((column) => column.name === "leaseUntil")?.nn, 0);
    } finally {
      db.close();
    }
  });

  it("keeps the SQL file byte-identical to the built-in additive list", () => {
    const disk = readFileSync("prisma/sql/20261009_analysis_plan_species.sql", "utf8");
    assert.equal(disk.trim(), additive.ADDITIVE_SQLITE_SQL.trim());
    const columns = additive.parseAdditiveSqliteSql(disk);
    assert.ok(columns.some((column) => column.table === "ScheduledTask" && column.column === "leaseToken"));
    assert.ok(columns.some((column) => column.table === "ScheduledTask" && column.column === "leaseUntil"));
  });

  it("rejects non-additive or mismatched lease DDL", () => {
    assert.throws(
      () => additive.parseAdditiveSqliteSql('-- column ScheduledTask.leaseToken\nDROP TABLE "ScheduledTask";'),
      /non-additive/,
    );
    assert.throws(
      () => additive.parseAdditiveSqliteSql('-- column ScheduledTask.leaseToken\nALTER TABLE "ScheduledTask" DROP COLUMN "leaseToken";'),
      /non-additive/,
    );
  });

  it("round-trips a nullable DateTime through the additive column", async () => {
    const userId = await seedUser();
    const leaseUntil = new Date("2026-11-10T01:02:03.000Z");
    const task = await seedTask(userId, { leaseToken: "token-1", leaseUntil });
    const read = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
    assert.equal(read.leaseToken, "token-1");
    assert.equal(read.leaseUntil?.toISOString(), leaseUntil.toISOString());
    const db = new DatabaseSync(dbFile);
    try {
      const raw = db.prepare('SELECT typeof(leaseUntil) AS t, COUNT(*) AS n FROM "ScheduledTask" WHERE leaseToken = ?').get("token-1") as { t: string; n: number };
      assert.equal(raw.n, 1);
      assert.equal(raw.t, "integer", "Prisma stores SQLite DateTime as integer milliseconds");
    } finally {
      db.close();
    }
  });

  it("applies the same columns through the reviewed shell script", (t) => {
    // The Windows runner without Git Bash only has the WSL stub, which fails
    // with REGDB_E_CLASSNOTREG (and can hang for a minute). The script itself
    // is exercised on Linux CI; here we skip rather than fail for a missing
    // local tool, and never invoke the WSL stub.
    if (process.platform === "win32" && !existsSync(bash)) {
      t.skip("bash not usable in this environment (Git Bash missing)");
      return;
    }
    const legacyPath = join(root, "legacy-shell.db");
    const legacy = new DatabaseSync(legacyPath);
    legacy.exec(`
      CREATE TABLE "AnalysisPlan" (id TEXT PRIMARY KEY, userId TEXT NOT NULL, pipelineId TEXT NOT NULL, paramsJson TEXT NOT NULL DEFAULT '{}');
      CREATE TABLE "ScheduledTask" (
        id TEXT NOT NULL PRIMARY KEY, userId TEXT NOT NULL, conversationId TEXT, title TEXT NOT NULL DEFAULT '',
        prompt TEXT NOT NULL, intervalMinutes INTEGER NOT NULL DEFAULT 1440, status TEXT NOT NULL DEFAULT 'active',
        nextRunAt DATETIME NOT NULL, lastRunAt DATETIME, failureCount INTEGER NOT NULL DEFAULT 0,
        budgetFen INTEGER NOT NULL DEFAULT 0, createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    legacy.close();
    const out = execFileSync(bash, [bashPath(join(process.cwd(), "deploy/tencent-cloud/ensure-sqlite-additive.sh")), bashPath(legacyPath)], { encoding: "utf8", timeout: 20_000 });
    assert.match(out, /added ScheduledTask\.leaseToken/);
    assert.match(out, /added ScheduledTask\.leaseUntil/);
    const check = new DatabaseSync(legacyPath);
    try {
      const names = check.prepare(`SELECT name FROM pragma_table_info('ScheduledTask')`).all() as Array<{ name: string }>;
      assert.ok(names.some((row) => row.name === "leaseToken"));
      assert.ok(names.some((row) => row.name === "leaseUntil"));
    } finally {
      check.close();
    }
  });
});

describe("WP7-f pure lease and budget policy", () => {
  it("only due, active, unleased-or-expired tasks are claimable", () => {
    const now = new Date(1_000_000);
    const due = { status: "active", nextRunAt: new Date(now.getTime() - 1), leaseUntil: null };
    assert.equal(scheduled.canClaim(due, now), true);
    assert.equal(scheduled.canClaim({ ...due, status: "paused" }, now), false);
    assert.equal(scheduled.canClaim({ ...due, nextRunAt: new Date(now.getTime() + 1) }, now), false);
    assert.equal(scheduled.canClaim({ ...due, leaseUntil: new Date(now.getTime() + 60_000) }, now), false);
    assert.equal(scheduled.canClaim({ ...due, leaseUntil: new Date(now.getTime() - 1) }, now), true);
    assert.equal(scheduled.isLeaseExpired(undefined, now), true);
    assert.equal(scheduled.isLeaseExpired(now, now), false, "a lease exactly at now is still live");
  });

  it("selects the oldest due tasks and caps the batch", () => {
    const now = new Date(10_000);
    const tasks = [
      { id: "new", status: "active", nextRunAt: new Date(now.getTime() - 100), leaseUntil: null },
      { id: "old", status: "active", nextRunAt: new Date(now.getTime() - 900), leaseUntil: null },
      { id: "future", status: "active", nextRunAt: new Date(now.getTime() + 100), leaseUntil: null },
      { id: "leased", status: "active", nextRunAt: new Date(now.getTime() - 900), leaseUntil: new Date(now.getTime() + 5_000) },
    ];
    assert.deepEqual(scheduled.selectDueCandidates(tasks, now, 2).map((task) => task.id), ["old", "new"]);
    assert.equal(scheduled.selectDueCandidates(tasks, now, 0).length, 2, "invalid limit falls back to the default");
  });

  it("maps budgetFen into the run budgetJson contract", () => {
    assert.equal(scheduled.budgetJsonFromFen(120), JSON.stringify({ maxCostFen: 120 }));
    assert.equal(scheduled.budgetJsonFromFen(0), JSON.stringify({ maxCostFen: 0 }));
    assert.equal(scheduled.budgetJsonFromFen(-1), JSON.stringify({ maxCostFen: 0 }));
    assert.equal(scheduled.budgetJsonFromFen(scheduled.MAX_BUDGET_FEN + 1), JSON.stringify({ maxCostFen: 0 }));
  });

  it("derives one deterministic idempotency key and input hash per occurrence", () => {
    const occurrence = new Date("2026-11-09T00:00:00.000Z");
    assert.equal(
      scheduled.scheduledRunIdempotencyKey("task_1", occurrence),
      "scheduled-task:task_1:2026-11-09T00:00:00.000Z",
    );
    const task = { id: "task_1", userId: "user_1", prompt: "hello" };
    assert.equal(scheduled.scheduledRunInputHash(task, occurrence), scheduled.scheduledRunInputHash(task, occurrence));
    assert.notEqual(scheduled.scheduledRunInputHash(task, occurrence), scheduled.scheduledRunInputHash({ ...task, prompt: "other" }, occurrence));
    assert.match(scheduled.scheduledRunInputHash(task, occurrence), /^[a-f0-9]{64}$/);
  });

  it("leases are clamped and always in the future", () => {
    const now = new Date(0);
    assert.equal(scheduled.leaseDeadline(now, 0).getTime(), now.getTime() + scheduled.DEFAULT_LEASE_MS);
    assert.equal(scheduled.leaseDeadline(now, -5).getTime(), now.getTime() + scheduled.DEFAULT_LEASE_MS);
    assert.equal(scheduled.leaseDeadline(now, scheduled.MAX_LEASE_MS * 2).getTime(), now.getTime() + scheduled.MAX_LEASE_MS);
  });
});

describe("WP7-f dry run and claim", () => {
  it("dry run reads due tasks but writes nothing", async () => {
    const userId = await seedUser();
    const task = await seedTask(userId);
    const summary = await runner.runScheduledTasks({ enabled: false });
    assert.equal(summary.dryRun, true);
    assert.equal(summary.considered, 1);
    assert.deepEqual(summary.wouldRun.map((row) => row.taskId), [task.id]);
    const after = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
    assert.equal(after.leaseToken, null);
    assert.equal(after.lastRunAt, null);
    assert.equal(await prisma.agentRun.count(), 0);
    assert.equal(await prisma.conversation.count(), 0);
  });

  it("claims exactly one of two concurrent runners and refuses a live lease", async () => {
    const userId = await seedUser();
    const task = await seedTask(userId);
    const now = new Date();
    const results = await Promise.all([
      runner.claimScheduledTask({ taskId: task.id, leaseToken: "a", now }),
      runner.claimScheduledTask({ taskId: task.id, leaseToken: "b", now }),
    ]);
    assert.equal(results.filter(Boolean).length, 1);
    const claimed = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
    assert.ok(claimed.leaseToken === "a" || claimed.leaseToken === "b");
    assert.ok(claimed.leaseUntil && claimed.leaseUntil.getTime() > now.getTime());
    const again = await runner.claimScheduledTask({ taskId: task.id, leaseToken: "c", now });
    assert.equal(again, false, "a live lease is never stolen");
  });

  it("re-claims a task after its lease expired", async () => {
    const userId = await seedUser();
    const task = await seedTask(userId);
    const now = new Date();
    await prisma.scheduledTask.update({
      where: { id: task.id },
      data: { leaseToken: "stale", leaseUntil: new Date(now.getTime() - 60_000) },
    });
    assert.equal(await runner.claimScheduledTask({ taskId: task.id, leaseToken: "fresh", now }), true);
    const claimed = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
    assert.equal(claimed.leaseToken, "fresh");
  });
});

describe("WP7-f enqueue and tick", () => {
  it("enqueues conversation + user message + carrier AgentRun with the mapped budget", async () => {
    const userId = await seedUser();
    const task = await seedTask(userId);
    const now = new Date();
    const summary = await runner.runScheduledTasks({ enabled: true, now });
    assert.equal(summary.executed.length, 1);
    const executed = summary.executed[0];
    assert.ok(executed && executed.outcome === "executed");

    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: executed.runId } });
    assert.equal(run.userId, userId);
    // The scheduled-chat-turn consumer owns this carrier; `waiting_for_approval`
    // keeps scripts/agent-run-worker.ts from failing it before consumption.
    assert.equal(run.status, "waiting_for_approval");
    assert.equal(run.engineVersion, scheduled.SCHEDULED_RUN_ENGINE_VERSION);
    assert.equal("planId" in run, false);
    assert.equal(run.approvedPlanRevisionId, null);
    assert.ok(run.conversationId, "the run is bound to a conversation");
    assert.equal(
      run.idempotencyKey,
      scheduled.scheduledRunIdempotencyKey(task.id, task.nextRunAt),
    );
    assert.equal(run.inputHash, scheduled.scheduledRunInputHash(task, task.nextRunAt));
    assert.equal(run.budgetJson, JSON.stringify({ maxCostFen: 120 }));

    const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: run.conversationId! } });
    assert.equal(conversation.userId, userId);
    assert.ok(conversation.projectId, "AgentRun.projectId is NOT NULL, so a project is resolved/created");
    const messages = await prisma.message.findMany({ where: { conversationId: conversation.id } });
    assert.equal(messages.length, 1);
    assert.equal(messages[0].role, "user");
    assert.equal(messages[0].content, task.prompt);
    assert.deepEqual(JSON.parse(messages[0].payload), {
      source: "scheduled-task",
      taskId: task.id,
      scheduledFor: task.nextRunAt.toISOString(),
      budgetFen: 120,
    });
    const event = await prisma.agentRunEvent.findFirstOrThrow({ where: { runId: run.id } });
    assert.equal(event.type, scheduled.SCHEDULED_ENQUEUED_EVENT);

    const advanced = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
    assert.equal(advanced.lastRunAt?.getTime(), now.getTime());
    assert.equal(advanced.nextRunAt.getTime(), scheduled.nextRunAt(now, task.intervalMinutes).getTime());
    assert.equal(advanced.failureCount, 0);
    assert.equal(advanced.status, "active");
    assert.equal(advanced.leaseToken, null);
    assert.equal(advanced.leaseUntil, null);
  });

  it("reuses a user conversation and existing project when the task names one", async () => {
    const userId = await seedUser();
    const project = await prisma.project.create({ data: { userId, name: "p" } });
    const conversation = await prisma.conversation.create({ data: { userId, projectId: project.id } });
    const task = await seedTask(userId, { conversationId: conversation.id });
    const summary = await runner.runScheduledTasks({ enabled: true, now: new Date() });
    assert.equal(summary.executed.length, 1);
    const run = await prisma.agentRun.findFirstOrThrow({ where: { userId } });
    assert.equal(run.conversationId, conversation.id);
    assert.equal(run.projectId, project.id);
    assert.equal(await prisma.conversation.count({ where: { userId } }), 1);
    assert.equal(await prisma.project.count({ where: { userId } }), 1);
  });

  it("is idempotent for the same occurrence (crash between run insert and task advance)", async () => {
    const userId = await seedUser();
    const task = await seedTask(userId);
    const occurrence = task.nextRunAt;
    const first = await runner.enqueueScheduledTurn({ task, scheduledFor: occurrence });
    const second = await runner.enqueueScheduledTurn({ task, scheduledFor: occurrence });
    assert.equal(first.created, true);
    assert.equal(second.created, false);
    assert.equal(first.runId, second.runId);
    assert.equal(await prisma.agentRun.count(), 1);
  });

  it("a second tick immediately after one run does not enqueue again", async () => {
    const userId = await seedUser();
    await seedTask(userId);
    const first = await runner.runScheduledTasks({ enabled: true });
    assert.equal(first.executed.length, 1);
    const second = await runner.runScheduledTasks({ enabled: true });
    assert.equal(second.considered, 0);
    assert.equal(second.executed.length, 0);
    assert.equal(await prisma.agentRun.count(), 1);
  });

  it("two concurrent ticks over one due task create exactly one run", async () => {
    const userId = await seedUser();
    await seedTask(userId);
    const now = new Date();
    const [a, b] = await Promise.all([
      runner.runScheduledTasks({ enabled: true, now }),
      runner.runScheduledTasks({ enabled: true, now }),
    ]);
    assert.equal(a.executed.length + b.executed.length, 1);
    assert.equal(await prisma.agentRun.count(), 1);
    assert.equal(await prisma.message.count(), 1);
  });
});

describe("WP7-f failure policy", () => {
  it("counts failures, releases the lease and disables after five consecutive failures", async () => {
    const userId = await seedUser();
    const task = await seedTask(userId);
    const now = new Date();
    const failingEnqueue = async () => { throw new Error("synthetic_enqueue_failure"); };
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const current = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
      const result = await runner.processScheduledTask({
        task: current,
        now: new Date(now.getTime() + attempt * 1000),
        enqueue: failingEnqueue,
      });
      assert.equal(result.outcome, "failed");
      if (result.outcome !== "failed") return;
      assert.equal(result.failureCount, attempt);
      assert.equal(result.status, attempt >= 5 ? "disabled" : "active");
      const row = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
      assert.equal(row.failureCount, attempt);
      assert.equal(row.leaseToken, null, "the lease is released on failure");
      if (attempt < 5) {
        // Make the same task due again for the next attempt.
        await prisma.scheduledTask.update({
          where: { id: task.id },
          data: { nextRunAt: new Date(now.getTime() - 60_000), leaseUntil: null, leaseToken: null },
        });
      }
    }
    const disabled = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
    assert.equal(disabled.status, "disabled");
    const tick = await runner.runScheduledTasks({ enabled: true, now: new Date(now.getTime() + 60_000) });
    assert.equal(tick.considered, 0, "a disabled task is never scheduled again");
    assert.equal(await prisma.agentRun.count(), 0);
  });

  it("keeps the turn-level failure streak until the consumer reports the outcome", async () => {
    const userId = await seedUser();
    const task = await seedTask(userId, { failureCount: 3 });
    const summary = await runner.runScheduledTasks({ enabled: true, now: new Date() });
    assert.equal(summary.executed.length, 1);
    const row = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
    // A successful enqueue is not a successful turn: scheduled-chat-turn.ts owns
    // the success reset once the real chat turn runs.
    assert.equal(row.failureCount, 3);
    assert.equal(row.status, "active");
  });

  it("treats a missing conversation binding as a task failure (fail closed)", async () => {
    const userId = await seedUser();
    const task = await seedTask(userId, { conversationId: "conv_missing" });
    const summary = await runner.runScheduledTasks({ enabled: true, now: new Date() });
    assert.equal(summary.failed.length, 1);
    const failed = summary.failed[0];
    assert.ok(failed && failed.outcome === "failed");
    assert.match(failed.error, /scheduled_task_conversation_missing/);
    assert.equal(await prisma.agentRun.count(), 0);
    const row = await prisma.scheduledTask.findUniqueOrThrow({ where: { id: task.id } });
    assert.equal(row.failureCount, 1);
    assert.equal(row.leaseToken, null);
  });
});
