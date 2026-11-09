import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_BUDGET_FEN,
  MAX_TRACE_STEPS,
  parseSubagentTrace,
} from "../src/lib/agent/subagent";
import {
  configureSubagentRunner,
  prismaSubagentRepository,
  resolveSubagentBudget,
  runSubagentTask,
  type SubagentParentBudget,
  type SubagentRepository,
  type SubagentRunner,
  type SubagentTaskRecord,
} from "../src/lib/agent/subagent-executor";

const NOW = new Date("2026-11-09T12:00:00.000Z");

function taskRow(overrides: Partial<SubagentTaskRecord> = {}): SubagentTaskRecord {
  return {
    id: "task-1",
    userId: "user-1",
    parentRunId: "run-1",
    conversationId: "conv-1",
    seq: 0,
    name: "文献核查",
    role: "researcher",
    prompt: "check the citations",
    status: "queued",
    resultText: "",
    errorCode: "",
    traceJson: "[]",
    budgetFen: 0,
    depth: 1,
    createdAt: NOW,
    startedAt: null,
    finishedAt: null,
    ...overrides,
  };
}

function parentBudget(overrides: { maxCostFen?: number; actualFen?: number } = {}): SubagentParentBudget {
  return {
    found: true,
    budgetJson: JSON.stringify({
      cpuSeconds: 600,
      memoryMb: 2048,
      maxToolCalls: 8,
      maxCostFen: overrides.maxCostFen ?? 1000,
    }),
    consumedJson: JSON.stringify({ actualFen: overrides.actualFen ?? 0 }),
  };
}

type FakeRepoState = { row: SubagentTaskRecord; traceWrites: string[]; transitions: string[]; findCount: number };

function fakeRepo(
  row: SubagentTaskRecord,
  parent: SubagentParentBudget = parentBudget(),
  options: { traceWriteFails?: boolean; loseFirstTransition?: boolean } = {},
): { repo: SubagentRepository; state: FakeRepoState } {
  const state: FakeRepoState = { row: { ...row }, traceWrites: [], transitions: [], findCount: 0 };
  const repo: SubagentRepository = {
    async findOwnedTask(taskId, userId) {
      state.findCount += 1;
      if (state.row.id !== taskId || state.row.userId !== userId) return null;
      if (options.loseFirstTransition && state.transitions.length === 0) {
        state.row = { ...state.row, status: "cancelled" };
      }
      return { ...state.row };
    },
    async findParentRunBudget(taskId, userId) {
      if (taskId !== state.row.parentRunId || userId !== state.row.userId) return { found: false };
      return parent;
    },
    async transition({ taskId, userId, from, to, fields }) {
      state.transitions.push(`${from}->${to}`);
      if (state.row.id !== taskId || state.row.userId !== userId || state.row.status !== from) return null;
      state.row = { ...state.row, ...fields, status: to };
      return { ...state.row };
    },
    async writeTrace({ traceJson }) {
      if (options.traceWriteFails) throw new Error("trace store down");
      state.traceWrites.push(traceJson);
      state.row = { ...state.row, traceJson };
      return true;
    },
  };
  return { repo, state };
}

function runner(result: Awaited<ReturnType<SubagentRunner>>): { runner: SubagentRunner; calls: number } {
  const box: { calls: number; runner: SubagentRunner } = {
    calls: 0,
    runner: async (input) => {
      box.calls += 1;
      await input.emit({ kind: "thinking", text: "reading the paper" });
      await input.emit({ kind: "tool", text: "search_pubmed({ q: 'citations' })" });
      return result;
    },
  };
  return box;
}

test("queued → done persists the nested trace and the result", async () => {
  configureSubagentRunner(null);
  const { repo, state } = fakeRepo(taskRow());
  const run = runner({ ok: true, text: "3 citations verified; 1 mismatch fixed." });
  const result = await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo,
    runner: run.runner,
    now: () => NOW,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(run.calls, 1);
  assert.equal(result.task.status, "done");
  assert.equal(result.task.resultText, "3 citations verified; 1 mismatch fixed.");
  assert.equal(result.task.errorCode, "");
  assert.equal(result.task.startedAt?.toISOString(), NOW.toISOString());
  assert.equal(result.task.finishedAt?.toISOString(), NOW.toISOString());
  assert.deepEqual(state.transitions, ["queued->running", "running->done"]);
  assert.deepEqual(
    result.trace.map((step) => step.kind),
    ["status", "thinking", "tool", "result"],
  );
  assert.deepEqual(
    result.trace.map((step) => step.text),
    ["running", "reading the paper", "search_pubmed({ q: 'citations' })", "3 citations verified; 1 mismatch fixed."],
  );
  for (const step of result.trace) assert.equal(step.at, NOW.toISOString());
  // The queued→running transition carries the first trace; then one write per emitted step.
  assert.equal(state.traceWrites.length, 2);
  assert.equal(parseSubagentTrace(state.row.traceJson).length, 4);
});

test("queued → error records errorCode and an error trace step", async () => {
  configureSubagentRunner(null);
  const { repo, state } = fakeRepo(taskRow());
  const run = runner({ ok: false, error: "model timeout after 30s", errorCode: "model_timeout" });
  const result = await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo,
    runner: run.runner,
    now: () => NOW,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.task.status, "error");
  assert.equal(result.task.errorCode, "model_timeout");
  assert.equal(result.task.resultText, "");
  assert.equal(result.task.finishedAt?.toISOString(), NOW.toISOString());
  assert.deepEqual(state.transitions, ["queued->running", "running->error"]);
  const last = result.trace.at(-1);
  assert.equal(last?.kind, "error");
  assert.equal(last?.text, "model timeout after 30s");
});

test("a runner that throws is converted into a terminal error", async () => {
  configureSubagentRunner(null);
  const { repo } = fakeRepo(taskRow());
  const result = await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo,
    runner: async () => {
      throw new Error("boom");
    },
    now: () => NOW,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.task.status, "error");
  assert.equal(result.task.errorCode, "runner_threw");
  assert.equal(result.trace.at(-1)?.text, "boom");
});

test("an empty result is an error, not a done task", async () => {
  configureSubagentRunner(null);
  const { repo } = fakeRepo(taskRow());
  const result = await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo,
    runner: async () => ({ ok: true, text: "   " }),
    now: () => NOW,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.task.status, "error");
  assert.equal(result.task.errorCode, "empty_result");
});

test("a done task cannot run again", async () => {
  configureSubagentRunner(null);
  const { repo, state } = fakeRepo(taskRow({ status: "done", resultText: "already ran" }));
  let called = 0;
  const result = await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo,
    runner: async () => {
      called += 1;
      return { ok: true, text: "again" };
    },
    now: () => NOW,
  });
  assert.deepEqual(result, { ok: false, error: "invalid_state", httpStatus: 409, task: state.row });
  assert.equal(called, 0);
  assert.equal(state.row.resultText, "already ran");
  assert.deepEqual(state.transitions, []);
});

test("running and cancelled tasks are not runnable", async () => {
  configureSubagentRunner(null);
  for (const status of ["running", "cancelled"]) {
    const { repo, state } = fakeRepo(taskRow({ status }));
    const result = await runSubagentTask({
      taskId: "task-1",
      userId: "user-1",
      repo,
      runner: async () => ({ ok: true, text: "x" }),
      now: () => NOW,
    });
    assert.equal(result.ok, false);
    if (result.ok) continue;
    assert.equal(result.error, "invalid_state");
    assert.equal(state.row.status, status);
  }
});

test("a child budget above the parent's remaining budget is refused before running", async () => {
  configureSubagentRunner(null);
  const { repo, state } = fakeRepo(taskRow({ budgetFen: 500 }), parentBudget({ maxCostFen: 1000, actualFen: 750 }));
  let called = 0;
  const result = await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo,
    runner: async () => {
      called += 1;
      return { ok: true, text: "ran" };
    },
    now: () => NOW,
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error, "budget_exceeded");
  assert.equal(result.httpStatus, 409);
  assert.equal(called, 0);
  assert.equal(state.row.status, "queued");
  assert.equal(state.row.startedAt, null);
  assert.deepEqual(state.transitions, []);
});

test("the child budget cannot exceed the global ceiling", async () => {
  configureSubagentRunner(null);
  const { repo, state } = fakeRepo(taskRow({ budgetFen: MAX_BUDGET_FEN + 1 }), parentBudget({ maxCostFen: 10_000_000 }));
  const result = await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo,
    runner: async () => ({ ok: true, text: "ran" }),
    now: () => NOW,
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error, "budget_exceeded");
  assert.equal(state.row.status, "queued");
});

test("budget 0 inherits the parent remaining budget, capped by the ceiling", async () => {
  assert.deepEqual(resolveSubagentBudget({ budgetFen: 0 }, parentBudget({ maxCostFen: 800, actualFen: 300 })), {
    ok: true,
    effectiveFen: 500,
    inherited: true,
    parentRemainingFen: 500,
  });
  assert.deepEqual(resolveSubagentBudget({ budgetFen: 0 }, parentBudget({ maxCostFen: 10_000_000, actualFen: 0 })), {
    ok: true,
    effectiveFen: MAX_BUDGET_FEN,
    inherited: true,
    parentRemainingFen: 10_000_000,
  });
  // The runner receives the inherited number.
  configureSubagentRunner(null);
  const { repo } = fakeRepo(taskRow({ budgetFen: 0 }), parentBudget({ maxCostFen: 900, actualFen: 400 }));
  let seen: number | null = null;
  await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo,
    runner: async (input) => {
      seen = input.budgetFen;
      return { ok: true, text: "done" };
    },
    now: () => NOW,
  });
  assert.equal(seen, 500);
});

test("an unreadable parent budget never widens spend", () => {
  const corrupt: SubagentParentBudget = { found: true, budgetJson: "{not json", consumedJson: "[]" };
  assert.deepEqual(resolveSubagentBudget({ budgetFen: 0 }, corrupt), {
    ok: true,
    effectiveFen: 0,
    inherited: true,
    parentRemainingFen: null,
  });
  assert.deepEqual(resolveSubagentBudget({ budgetFen: 200 }, corrupt), {
    ok: true,
    effectiveFen: 200,
    inherited: false,
    parentRemainingFen: null,
  });
  // Consumed > ceiling clamps the remaining at 0 instead of going negative.
  assert.deepEqual(
    resolveSubagentBudget({ budgetFen: 0 }, parentBudget({ maxCostFen: 100, actualFen: 400 })),
    { ok: true, effectiveFen: 0, inherited: true, parentRemainingFen: 0 },
  );
});

test("another user's task and another user's parent run read as not_found", async () => {
  configureSubagentRunner(null);
  const foreign = fakeRepo(taskRow({ userId: "user-2" }));
  let called = 0;
  const result = await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo: foreign.repo,
    runner: async () => {
      called += 1;
      return { ok: true, text: "x" };
    },
    now: () => NOW,
  });
  assert.deepEqual(result, { ok: false, error: "not_found", httpStatus: 404, task: null });
  assert.equal(called, 0);

  // Parent run missing / foreign: the repository reports found:false for a mismatched user.
  const parentMissing: SubagentParentBudget = { found: false };
  const orphan = fakeRepo(taskRow(), parentMissing);
  const orphanResult = await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo: orphan.repo,
    runner: async () => ({ ok: true, text: "x" }),
    now: () => NOW,
  });
  assert.equal(orphanResult.ok, false);
  if (orphanResult.ok) return;
  assert.equal(orphanResult.error, "not_found");
  assert.equal(orphanResult.task?.status, "queued");
});

test("depth !== 1 is refused (one level only)", async () => {
  configureSubagentRunner(null);
  const { repo } = fakeRepo(taskRow({ depth: 2 }));
  const result = await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo,
    runner: async () => ({ ok: true, text: "x" }),
    now: () => NOW,
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error, "nested_not_allowed");
});

test("a lost queued→running compare-and-set refuses instead of double-running", async () => {
  configureSubagentRunner(null);
  const { repo, state } = fakeRepo(taskRow(), parentBudget(), { loseFirstTransition: true });
  let called = 0;
  const result = await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo,
    runner: async () => {
      called += 1;
      return { ok: true, text: "x" };
    },
    now: () => NOW,
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error, "invalid_state");
  assert.equal(called, 0);
  assert.equal(state.row.status, "cancelled");
});

test("a corrupt stored trace does not break the run", async () => {
  configureSubagentRunner(null);
  const { repo } = fakeRepo(taskRow({ traceJson: '{"broken": true, not-json' }));
  const result = await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo,
    runner: async () => ({ ok: true, text: "done" }),
    now: () => NOW,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.task.status, "done");
  assert.deepEqual(
    result.trace.map((step) => step.kind),
    ["status", "result"],
  );
});

test("a failing trace store does not fail the run", async () => {
  configureSubagentRunner(null);
  const { repo, state } = fakeRepo(taskRow(), parentBudget(), { traceWriteFails: true });
  const result = await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo,
    runner: async (input) => {
      await input.emit({ kind: "thinking", text: "still going" });
      return { ok: true, text: "done" };
    },
    now: () => NOW,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.task.status, "done");
  assert.equal(state.traceWrites.length, 0);
  assert.deepEqual(
    result.trace.map((step) => step.kind),
    ["status", "thinking", "result"],
  );
});

test("without a configured runner the task stays queued (fail closed)", async () => {
  configureSubagentRunner(null);
  const previousEnv = process.env.BIOGENIUS_SUBAGENT_RUNNER;
  delete process.env.BIOGENIUS_SUBAGENT_RUNNER;
  try {
    const { repo, state } = fakeRepo(taskRow());
    let called = 0;
    const result = await runSubagentTask({
      taskId: "task-1",
      userId: "user-1",
      repo,
      runner: undefined,
      now: () => NOW,
    });
    // `runner: undefined` falls back to the configured runner (null) and then the
    // env gate (unset), so nothing may run.
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.error, "runner_unavailable");
    assert.equal(result.httpStatus, 503);
    assert.equal(state.row.status, "queued");
    assert.deepEqual(state.transitions, []);
    assert.equal(called, 0);
    // The exported factory is a real default for the API route, not a test stub.
    assert.equal(typeof prismaSubagentRepository, "function");
  } finally {
    if (previousEnv === undefined) delete process.env.BIOGENIUS_SUBAGENT_RUNNER;
    else process.env.BIOGENIUS_SUBAGENT_RUNNER = previousEnv;
  }
});

test("BIOGENIUS_SUBAGENT_RUNNER=default selects the env-gated real runner", async () => {
  configureSubagentRunner(null);
  const previousEnv = process.env.BIOGENIUS_SUBAGENT_RUNNER;
  process.env.BIOGENIUS_SUBAGENT_RUNNER = "default";
  try {
    const { repo } = fakeRepo(taskRow());
    const result = await runSubagentTask({ taskId: "task-1", userId: "user-1", repo, now: () => NOW });
    // The real runner is terminal: without credentials it fails on LLM config,
    // otherwise it fails closed on the missing conversation bill. Either way the
    // executor records a structured error and never opens a network call here.
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.task.status, "error");
    assert.match(result.task.errorCode, /^(llm_config_|billing_)/);
  } finally {
    if (previousEnv === undefined) delete process.env.BIOGENIUS_SUBAGENT_RUNNER;
    else process.env.BIOGENIUS_SUBAGENT_RUNNER = previousEnv;
    configureSubagentRunner(null);
  }
});

test("a configured runner is used when the call does not inject one", async () => {
  const { repo } = fakeRepo(taskRow());
  let calls = 0;
  configureSubagentRunner(async () => {
    calls += 1;
    return { ok: true, text: "from the configured runner" };
  });
  try {
    const result = await runSubagentTask({ taskId: "task-1", userId: "user-1", repo, now: () => NOW });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.task.resultText, "from the configured runner");
    assert.equal(calls, 1);
  } finally {
    configureSubagentRunner(null);
  }
});

test("the trace stays inside the contract limits", async () => {
  configureSubagentRunner(null);
  const { repo } = fakeRepo(taskRow());
  const result = await runSubagentTask({
    taskId: "task-1",
    userId: "user-1",
    repo,
    runner: async (input) => {
      for (let i = 0; i < MAX_TRACE_STEPS + 10; i += 1) {
        await input.emit({ kind: "tool", text: `step ${i}` });
      }
      return { ok: true, text: "done" };
    },
    now: () => NOW,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.trace.length, MAX_TRACE_STEPS);
  assert.equal(result.trace.at(-1)?.kind, "result");
  assert.equal(result.trace.at(-1)?.text, "done");
  assert.ok(result.trace.slice(0, -1).every((step) => step.kind === "tool"));
});
