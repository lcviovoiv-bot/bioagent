import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import {
  MAX_BUDGET_FEN,
  MAX_FAILURES,
  MAX_INTERVAL_MINUTES,
  MIN_INTERVAL_MINUTES,
  afterRun,
  isDue,
  nextRunAt,
  validateScheduleInput,
} from "../src/lib/workflow/scheduled-task";

test("a prompt with defaults validates", () => {
  const result = validateScheduleInput({ prompt: "  每日汇总昨天的任务  " });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.prompt, "每日汇总昨天的任务");
  assert.equal(result.value.intervalMinutes, 24 * 60);
  assert.equal(result.value.budgetFen, 0);
  assert.equal(result.value.title, "");
  assert.equal(result.value.conversationId, null);
});

test("empty or over-long prompts are rejected", () => {
  assert.deepEqual(validateScheduleInput({ prompt: "   " }), { ok: false, error: "invalid_prompt" });
  assert.deepEqual(validateScheduleInput({ prompt: "a".repeat(4001) }), { ok: false, error: "invalid_prompt" });
  assert.deepEqual(validateScheduleInput({ prompt: "line\u0000break" }), { ok: false, error: "invalid_prompt" });
  assert.deepEqual(validateScheduleInput(null), { ok: false, error: "invalid_prompt" });
});

test("intervals are bounded", () => {
  assert.deepEqual(validateScheduleInput({ prompt: "x", intervalMinutes: MIN_INTERVAL_MINUTES - 1 }), {
    ok: false,
    error: "invalid_interval",
  });
  assert.deepEqual(validateScheduleInput({ prompt: "x", intervalMinutes: MAX_INTERVAL_MINUTES + 1 }), {
    ok: false,
    error: "invalid_interval",
  });
  assert.deepEqual(validateScheduleInput({ prompt: "x", intervalMinutes: "abc" }), { ok: false, error: "invalid_interval" });
  const ok = validateScheduleInput({ prompt: "x", intervalMinutes: "15" });
  assert.equal(ok.ok && ok.value.intervalMinutes, 15);
});

test("budget is optional and capped", () => {
  assert.deepEqual(validateScheduleInput({ prompt: "x", budgetFen: MAX_BUDGET_FEN + 1 }), {
    ok: false,
    error: "invalid_budget",
  });
  assert.deepEqual(validateScheduleInput({ prompt: "x", budgetFen: -1 }), { ok: false, error: "invalid_budget" });
  const ok = validateScheduleInput({ prompt: "x", budgetFen: 120 });
  assert.equal(ok.ok && ok.value.budgetFen, 120);
});

test("conversation ids are validated when provided", () => {
  const bad = validateScheduleInput({ prompt: "x", conversationId: "not a conversation" });
  assert.deepEqual(bad, { ok: false, error: "invalid_conversation" });
  const empty = validateScheduleInput({ prompt: "x", conversationId: "" });
  assert.equal(empty.ok && empty.value.conversationId, null);
});

test("next run is a whole interval ahead", () => {
  const from = new Date("2026-11-09T00:00:00.000Z");
  assert.equal(nextRunAt(from, 30).toISOString(), "2026-11-09T00:30:00.000Z");
  assert.equal(nextRunAt(from, 0).toISOString(), new Date(from.getTime() + MIN_INTERVAL_MINUTES * 60_000).toISOString());
});

test("due means active and at-or-past the due time", () => {
  const now = new Date("2026-11-09T12:00:00.000Z");
  assert.equal(isDue({ status: "active", nextRunAt: new Date("2026-11-09T11:59:00.000Z") }, now), true);
  assert.equal(isDue({ status: "paused", nextRunAt: new Date("2026-11-09T11:59:00.000Z") }, now), false);
  assert.equal(isDue({ status: "active", nextRunAt: new Date("2026-11-09T12:01:00.000Z") }, now), false);
});

test("failure bookkeeping disables the task at the fifth failure", () => {
  assert.deepEqual(afterRun(0, false), { failureCount: 0, status: "active" });
  assert.deepEqual(afterRun(MAX_FAILURES - 2, true), { failureCount: MAX_FAILURES - 1, status: "active" });
  assert.deepEqual(afterRun(MAX_FAILURES - 1, true), { failureCount: MAX_FAILURES, status: "disabled" });
  assert.deepEqual(afterRun(MAX_FAILURES, true), { failureCount: MAX_FAILURES + 1, status: "disabled" });
  assert.deepEqual(afterRun(MAX_FAILURES, false), { failureCount: 0, status: "active" });
});
test("the reviewed SQL file creates the table, defaults and indexes", () => {
  const dir = mkdtempSync(join(tmpdir(), "scheduled-task-"));
  try {
    const db = new DatabaseSync(join(dir, "db.sqlite"));
    db.exec(`CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY);`);
    db.exec(readFileSync("prisma/sql/20261109_scheduled_task.sql", "utf8"));
    db.exec(`INSERT INTO "User"(id) VALUES('u1');`);
    db.prepare(
      `INSERT INTO "ScheduledTask"(id, userId, prompt, nextRunAt) VALUES(?, ?, ?, CURRENT_TIMESTAMP)`,
    ).run("t1", "u1", "每日汇总");
    const row = db
      .prepare(`SELECT status, intervalMinutes, failureCount, budgetFen, title FROM "ScheduledTask" WHERE id='t1'`)
      .get() as { status: string; intervalMinutes: number; failureCount: number; budgetFen: number; title: string };
    assert.equal(row.status, "active");
    assert.equal(row.intervalMinutes, 1440);
    assert.equal(row.failureCount, 0);
    assert.equal(row.budgetFen, 0);
    assert.equal(row.title, "");
    const indexes = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='ScheduledTask'`)
      .all() as Array<{ name: string }>;
    assert.ok(indexes.some((entry) => entry.name === "ScheduledTask_status_nextRunAt_idx"));
    assert.ok(indexes.some((entry) => entry.name === "ScheduledTask_userId_idx"));
    // Re-running the file must stay safe.
    db.exec(readFileSync("prisma/sql/20261109_scheduled_task.sql", "utf8"));
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
