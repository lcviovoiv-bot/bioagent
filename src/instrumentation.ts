export async function register() {
  // Keep Node-only imports inside a positive runtime branch so Next can remove
  // them from the Edge instrumentation bundle at compile time.
  if (process.env.NEXT_RUNTIME === "nodejs") {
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
    const { startSshHpcPoller } = await import("@/lib/hpc/ssh-poller");
    startSshHpcPoller();
  }
}
