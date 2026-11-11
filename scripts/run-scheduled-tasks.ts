#!/usr/bin/env npx tsx
/**
 * WP7-f scheduled-task executor entry point.
 *
 * Started by `biogenius-scheduled-tasks.timer` (oneshot, every minute). One tick:
 * find due tasks, atomically claim them with a lease, enqueue one queued AgentRun
 * per occurrence, advance the schedule and apply the failure policy.
 *
 * Safety default: unless `BIOGENIUS_SCHEDULER_ENABLED=1` this is a DRY RUN —
 * it prints what it would do and writes nothing. Pass `--dry-run` to force that
 * mode even when the flag is on (used by the deploy preflight).
 *
 * Environment:
 *   BIOGENIUS_SCHEDULER_ENABLED=1          enable execution (default: dry run)
 *   BIOGENIUS_SCHEDULER_BATCH_SIZE=20      max due tasks per tick (1..100)
 *   BIOGENIUS_SCHEDULER_LEASE_MS=60000     claim lease length (1 min .. 15 min)
 *   BIOGENIUS_SCHEDULER_CONSUMER=engine    consume pending occurrences as real
 *                                          chat turns (default: pending handoff)
 *   BIOGENIUS_SCHEDULER_CONSUMER_BATCH=1   max occurrences consumed per tick (1..5)
 */
import { prisma } from "../src/lib/db";
import {
  DEFAULT_BATCH_SIZE,
  DEFAULT_LEASE_MS,
  MAX_BATCH_SIZE,
  MAX_LEASE_MS,
} from "../src/lib/workflow/scheduled-task";
import { runScheduledTasks } from "../src/lib/workflow/scheduled-task-runner";
import {
  DEFAULT_CONSUMER_BATCH,
  MAX_CONSUMER_BATCH,
  consumeScheduledChatTurns,
} from "../src/lib/workflow/scheduled-chat-turn";

function positiveInt(raw: string | undefined, fallback: number, max: number): number {
  const value = raw === undefined ? Number.NaN : Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) return fallback;
  return Math.min(value, max);
}

async function main(): Promise<void> {
  const forceDryRun = process.argv.includes("--dry-run");
  // An explicit CLI dry run is read-only. The timer can own the watchdog
  // independently of whether scheduled chat execution is enabled.
  if (!forceDryRun && process.env.BIOGENIUS_WATCHDOG_SWEEP === "external") {
    try {
      const { sweepWatchdogOnce } = await import("../src/lib/billing/watchdog-sweep");
      await sweepWatchdogOnce();
    } catch (error) {
      console.error("[scheduled-tasks] watchdog sweep failed:", error instanceof Error ? error.message : String(error));
    }
  }
  const enabled = process.env.BIOGENIUS_SCHEDULER_ENABLED === "1" && !forceDryRun;
  const batchSize = positiveInt(process.env.BIOGENIUS_SCHEDULER_BATCH_SIZE, DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE);
  const leaseMs = positiveInt(process.env.BIOGENIUS_SCHEDULER_LEASE_MS, DEFAULT_LEASE_MS, MAX_LEASE_MS);
  const consumerMode = (process.env.BIOGENIUS_SCHEDULER_CONSUMER ?? "").trim().toLowerCase() === "engine" ? "engine" : "pending";
  const consumerBatch = positiveInt(process.env.BIOGENIUS_SCHEDULER_CONSUMER_BATCH, DEFAULT_CONSUMER_BATCH, MAX_CONSUMER_BATCH);

  const summary = await runScheduledTasks({ enabled, batchSize, leaseMs });
  if (summary.dryRun) {
    console.log(
      `[scheduled-tasks] DRY RUN (set BIOGENIUS_SCHEDULER_ENABLED=1 to execute) due=${summary.considered} batch=${batchSize} leaseMs=${leaseMs}`,
    );
    for (const task of summary.wouldRun) {
      console.log(`[scheduled-tasks] would-run task=${task.taskId} nextRunAt=${task.nextRunAt} interval=${task.intervalMinutes}m budgetFen=${task.budgetFen}`);
    }
    return;
  }

  console.log(
    `[scheduled-tasks] tick considered=${summary.considered} executed=${summary.executed.length} failed=${summary.failed.length} skipped=${summary.skipped.length}`,
  );
  for (const row of summary.executed) {
    if (row.outcome !== "executed") continue;
    console.log(`[scheduled-tasks] executed task=${row.taskId} run=${row.runId} conversation=${row.conversationId} created=${row.created} nextRunAt=${row.nextRunAt.toISOString()}`);
  }
  for (const row of summary.failed) {
    if (row.outcome !== "failed") continue;
    console.log(`[scheduled-tasks] failed task=${row.taskId} error=${row.error} failureCount=${row.failureCount} status=${row.status} nextRunAt=${row.nextRunAt.toISOString()}`);
  }
  for (const row of summary.skipped) {
    if (row.outcome !== "skipped") continue;
    console.log(`[scheduled-tasks] skipped task=${row.taskId} reason=${row.reason}`);
  }

  // Consumer wiring (WP7-f real linkage). Default `pending` keeps the previous
  // handoff-only behaviour: occurrences stay as carrier runs for a future
  // consumer. `engine` runs one real chat turn per pending occurrence through
  // the same engine entry /api/chat uses.
  if (consumerMode !== "engine") {
    console.log("[scheduled-tasks] consumer=pending (set BIOGENIUS_SCHEDULER_CONSUMER=engine to execute turns)");
    return;
  }
  const consumerSummary = await consumeScheduledChatTurns({ enabled: true, batchSize: consumerBatch });
  console.log(
    `[scheduled-tasks] consumer=engine pending=${consumerSummary.considered} consumed=${consumerSummary.consumed.length} failed=${consumerSummary.failed.length} skipped=${consumerSummary.skipped.length}`,
  );
  for (const row of consumerSummary.consumed) {
    if (row.outcome !== "consumed") continue;
    console.log(`[scheduled-tasks] turn-consumed task=${row.taskId} engineRun=${row.engineRunId ?? "none"} budgetCapFen=${row.budgetCapFen ?? "account-default"}`);
  }
  for (const row of consumerSummary.failed) {
    if (row.outcome !== "failed") continue;
    console.log(`[scheduled-tasks] turn-failed task=${row.taskId} code=${row.code} failureCount=${row.failureCount} status=${row.status}`);
  }
  for (const row of consumerSummary.skipped) {
    if (row.outcome !== "skipped") continue;
    console.log(`[scheduled-tasks] turn-skipped carrier=${row.carrierRunId} reason=${row.reason}`);
  }
}

main()
  .catch((error) => {
    console.error("[scheduled-tasks] fatal:", error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
