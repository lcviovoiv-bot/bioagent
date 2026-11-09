import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import {
  MAX_SUBAGENTS_PER_RUN,
  SUBAGENT_ROLES,
  appendSubagentTrace,
  canDelegateAtDepth,
  canTransitionSubagent,
  parseSubagentTrace,
  validateSubagentRequest,
} from "../src/lib/agent/subagent";

test("a valid request is accepted with defaults", () => {
  const result = validateSubagentRequest({ name: "文献核查", role: "researcher", prompt: "check the citations" });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.value, { name: "文献核查", role: "researcher", prompt: "check the citations", budgetFen: 0 });
});

test("the role allowlist is closed", () => {
  assert.deepEqual(SUBAGENT_ROLES, ["researcher", "reviewer", "planner"]);
  assert.deepEqual(validateSubagentRequest({ name: "n", role: "admin", prompt: "p" }), { ok: false, error: "invalid_role" });
  assert.deepEqual(validateSubagentRequest({ name: "n", role: "", prompt: "p" }), { ok: false, error: "invalid_role" });
});

test("names and prompts are validated", () => {
  assert.deepEqual(validateSubagentRequest({ name: "   ", role: "researcher", prompt: "p" }), {
    ok: false,
    error: "invalid_name",
  });
  assert.deepEqual(validateSubagentRequest({ name: "n".repeat(65), role: "researcher", prompt: "p" }), {
    ok: false,
    error: "invalid_name",
  });
  assert.deepEqual(validateSubagentRequest({ name: "n", role: "researcher", prompt: "p".repeat(4001) }), {
    ok: false,
    error: "invalid_prompt",
  });
  assert.deepEqual(validateSubagentRequest(null), { ok: false, error: "invalid_name" });
});

test("budget is capped by the ceiling and by the parent's remaining budget", () => {
  assert.deepEqual(validateSubagentRequest({ name: "n", role: "reviewer", prompt: "p", budgetFen: 50_001 }), {
    ok: false,
    error: "invalid_budget",
  });
  assert.deepEqual(
    validateSubagentRequest({ name: "n", role: "reviewer", prompt: "p", budgetFen: 900 }, { remainingFen: 500 }),
    { ok: false, error: "invalid_budget" },
  );
  const ok = validateSubagentRequest({ name: "n", role: "reviewer", prompt: "p", budgetFen: 500 }, { remainingFen: 500 });
  assert.equal(ok.ok && ok.value.budgetFen, 500);
});

test("a parent run cannot exceed the child limit", () => {
  assert.deepEqual(
    validateSubagentRequest({ name: "n", role: "planner", prompt: "p" }, { existingChildren: MAX_SUBAGENTS_PER_RUN }),
    { ok: false, error: "too_many_children" },
  );
});

test("only direct children may run (no nested delegation)", () => {
  assert.equal(canDelegateAtDepth(1), true);
  assert.equal(canDelegateAtDepth(0), false);
  assert.equal(canDelegateAtDepth(2), false);
  assert.equal(canDelegateAtDepth(Number.NaN), false);
});

test("the trace appends valid steps and caps the list", () => {
  let trace = appendSubagentTrace("", { kind: "status", text: "queued", at: "2026-11-09T00:00:00.000Z" });
  trace = appendSubagentTrace(trace, { kind: "thinking", text: "  reading the paper  ", at: "2026-11-09T00:00:01.000Z" });
  const steps = parseSubagentTrace(trace);
  assert.equal(steps.length, 2);
  assert.equal(steps[1].text, "reading the paper");
  // Invalid steps leave the trace untouched instead of corrupting it.
  assert.equal(parseSubagentTrace(appendSubagentTrace(trace, { kind: "nope", text: "x" })).length, 2);
  assert.equal(parseSubagentTrace(appendSubagentTrace(trace, { kind: "tool", text: "   " })).length, 2);
  let capped = "";
  for (let i = 0; i < 210; i += 1) capped = appendSubagentTrace(capped, { kind: "tool", text: `step ${i}`, at: "t" });
  assert.equal(parseSubagentTrace(capped).length, 200);
});

test("the trace parser is defensive", () => {
  assert.deepEqual(parseSubagentTrace("not json"), []);
  assert.deepEqual(parseSubagentTrace("{}"), []);
  assert.deepEqual(parseSubagentTrace('[{"kind":"tool","text":"x"}]'), []);
  assert.deepEqual(parseSubagentTrace("[null, 3, {\"kind\":\"nope\",\"text\":\"x\",\"at\":\"t\"}]"), []);
});

test("status transitions are explicit", () => {
  assert.equal(canTransitionSubagent("queued", "running"), true);
  assert.equal(canTransitionSubagent("running", "done"), true);
  assert.equal(canTransitionSubagent("running", "cancelled"), true);
  assert.equal(canTransitionSubagent("done", "running"), false);
  assert.equal(canTransitionSubagent("cancelled", "queued"), true);
  assert.equal(canTransitionSubagent("queued", "done"), false);
});
test("the reviewed SQL file creates the table, defaults and indexes", () => {
  const dir = mkdtempSync(join(tmpdir(), "subagent-task-"));
  try {
    const db = new DatabaseSync(join(dir, "db.sqlite"));
    db.exec(`CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY);`);
    db.exec(readFileSync("prisma/sql/20261109_subagent_task.sql", "utf8"));
    db.exec(`INSERT INTO "User"(id) VALUES('u1');`);
    db.prepare(
      `INSERT INTO "SubagentTask"(id, userId, parentRunId, name, prompt) VALUES(?, ?, ?, ?, ?)`,
    ).run("s1", "u1", "run1", "文献核查", "check citations");
    const row = db
      .prepare(`SELECT status, role, traceJson, budgetFen, depth, seq FROM "SubagentTask" WHERE id='s1'`)
      .get() as { status: string; role: string; traceJson: string; budgetFen: number; depth: number; seq: number };
    assert.equal(row.status, "queued");
    assert.equal(row.role, "researcher");
    assert.equal(row.traceJson, "[]");
    assert.equal(row.budgetFen, 0);
    assert.equal(row.depth, 1);
    assert.equal(row.seq, 0);
    const indexes = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='SubagentTask'`)
      .all() as Array<{ name: string }>;
    assert.ok(indexes.some((entry) => entry.name === "SubagentTask_parentRunId_seq_idx"));
    assert.ok(indexes.some((entry) => entry.name === "SubagentTask_userId_createdAt_idx"));
    db.exec(readFileSync("prisma/sql/20261109_subagent_task.sql", "utf8"));
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
