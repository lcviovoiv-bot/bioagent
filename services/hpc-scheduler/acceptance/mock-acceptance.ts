#!/usr/bin/env node
/**
 * End-to-end acceptance for the HPC scheduler — mock backend, no GPU, no network.
 *
 * What it proves, in one run:
 *   1. submit → queue → state machine → terminal, for all four Batch-1 GPU tools;
 *   2. results are reclaimed and normalised under `/mnt/results/`;
 *   3. the five activity counters match what the session SSE channel would push;
 *   4. quota admission refuses a second concurrent job (1 machine / 1 core / 16 GB);
 *   5. cancel semantics: queued → queue surface, running → job surface;
 *   6. every container descriptor resolves (image override typo surfaces here).
 *
 * Run:
 *   npx tsx services/hpc-scheduler/acceptance/mock-acceptance.ts
 *   npx tsx services/hpc-scheduler/acceptance/mock-acceptance.ts --json
 *
 * Exit code 0 means every assertion held. It prints a table, not a bare "ok", because
 * an acceptance run that fails has to be readable in a CI log.
 */

import { MemoryHpcStore } from "../../../src/lib/hpc/store";
import { HpcRunner } from "../src/runner";
import { createMockBackend } from "../src/backends";
import { BATCH1_GPU_TOOLS, listContainers } from "../src/tools";
import { SchedulerError } from "../src/types";
import { resolveHpcQuota } from "../../../src/lib/hpc/quota";

const asJson = process.argv.includes("--json");

type Check = { name: string; ok: boolean; detail: string };

const checks: Check[] = [];

function check(name: string, ok: boolean, detail: string): void {
  checks.push({ name, ok, detail });
}

async function main(): Promise<void> {
  const store = new MemoryHpcStore();
  const quota = resolveHpcQuota({} as NodeJS.ProcessEnv);
  const backend = createMockBackend();
  const runner = new HpcRunner({ backend, store, quota });
  const session = { sessionId: "sess_acceptance", userId: "user_acceptance" };

  // 0. Descriptors resolve for every Batch-1 tool, with the same quota as upstream.
  for (const container of listContainers({} as NodeJS.ProcessEnv)) {
    check(
      `descriptor ${container.toolId}`,
      container.image.length > 0 && container.gpuCount > 0 && container.memMb <= quota.maxMemoryGbPerMachine * 1024,
      `${container.image} · ${container.cpus} cpu · ${container.memMb} MiB · ${container.timeSec}s`,
    );
  }
  check("batch-1 tool count", BATCH1_GPU_TOOLS.length === 4, BATCH1_GPU_TOOLS.join(", "));

  // 1. Submit each tool in turn; drain the queue between tools so quota never blocks.
  const submitted: string[] = [];
  for (const toolId of BATCH1_GPU_TOOLS) {
    const job = await runner.submit({ ...session, toolId, seedPrompt: `[acceptance] ${toolId}` });
    submitted.push(job.id);
    check(`submit ${toolId}`, job.status === "running", `${job.id} → ${job.status} on ${job.adapter}`);

    let ticks = 0;
    let final = job;
    while (ticks < 6 && final.status !== "succeeded" && final.status !== "failed") {
      await runner.tick(session);
      final = (await store.getJob({ sessionId: session.sessionId, jobId: job.id }))!;
      ticks += 1;
    }
    check(`run ${toolId}`, final.status === "succeeded", `${ticks} tick(s) → ${final.status}`);
    check(
      `results ${toolId}`,
      final.results.length > 0 && final.results.every((path) => path.startsWith("/mnt/results/")),
      final.results.join(", ") || "(none)",
    );
    check(
      `results_path ${toolId}`,
      final.resultsPath === `/mnt/results/${job.id}/`,
      final.resultsPath,
    );
  }

  // 2. Counters agree with the rows.
  const after = await store.listJobs(session);
  const activity = await runner.tick(session);
  check(
    "activity counters",
    Object.keys(activity.activity).length === 5 && activity.activity.hpc_jobs === 0,
    JSON.stringify(activity.activity),
  );
  check("no job left active", after.every((job) => job.status === "succeeded"), `${after.length} jobs`);

  // 3. Quota: a second concurrent job must be refused *before* it becomes a row.
  const running = await runner.submit({ ...session, toolId: "boltz-2" });
  let refusalCode = "";
  try {
    await runner.submit({ ...session, toolId: "chai-1" });
  } catch (error) {
    refusalCode = error instanceof SchedulerError ? error.code : "non-scheduler-error";
  }
  check("quota refusal", refusalCode === "quota_cpu_cores", refusalCode || "accepted (BAD)");
  check(
    "refused job is not listed",
    (await store.listJobs(session)).filter((job) => job.status === "running").length === 1,
    `running=${(await store.listJobs(session)).filter((job) => job.status === "running").length}`,
  );

  // 4. Cancel semantics: running job stays running until the backend confirms.
  const cancelled = (await runner.cancel(running))!;
  check("cancel is a request", cancelled.status === "running" && Boolean(cancelled.cancelRequestedAt), cancelled.status);
  await runner.tick(session);
  const reallyCancelled = (await store.getJob({ sessionId: session.sessionId, jobId: running.id }))!;
  check("cancel confirmed by backend", reallyCancelled.status === "cancelled", reallyCancelled.status);

  // 5. The slot really is free afterwards: the next submit is admitted again.
  //    At the upstream quota (1 machine / 1 core) a second concurrent job can never
  //    queue — it is refused at admission — so "queued work" is exercised by the unit
  //    suite (`tests/hpc/hpc-scheduler.test.ts`) against a larger quota, not here.
  const next = await runner.submit({ ...session, toolId: "openmm-gpu" });
  check("slot released after cancel", next.status === "running", `${next.status} on ${next.adapter}`);

  const failed = checks.filter((entry) => !entry.ok);
  if (asJson) {
    process.stdout.write(`${JSON.stringify({ ok: failed.length === 0, checks }, null, 2)}\n`);
  } else {
    const width = Math.max(...checks.map((entry) => entry.name.length));
    for (const entry of checks) {
      process.stdout.write(`${entry.ok ? "PASS" : "FAIL"}  ${entry.name.padEnd(width)}  ${entry.detail}\n`);
    }
    process.stdout.write(`\n${checks.length - failed.length}/${checks.length} checks passed\n`);
  }
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`acceptance crashed: ${(error as Error).stack ?? String(error)}\n`);
  process.exitCode = 1;
});
