export async function register() {
  if (process.env.NEXT_RUNTIME && process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.NODE_ENV === "test" || process.env.BIOGENIUS_TEST_MODE === "1") return;

  const { auditRealRunnerDependencies } = await import("@/lib/pipelines/real/deps");
  const audit = await auditRealRunnerDependencies();
  for (const row of audit) {
    const line = `[biogenius] dep ${row.required ? "required" : "optional"} ${row.id} ${row.ok ? "ok" : "missing"}: ${row.detail}`;
    if (row.required && !row.ok) console.error(line);
    else if (!row.ok) console.warn(line);
  }

  const explicit = process.env.BIOGENIUS_HPC_POLLER;
  const enable = explicit === "1" || (explicit !== "0" && process.env.HPC_ADAPTER === "tianhe-yh");
  if (!enable) return;
  const { startHpcStatusPoller } = await import("@/lib/hpc/status-poller");
  startHpcStatusPoller();
}
