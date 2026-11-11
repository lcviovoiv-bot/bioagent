/** One JSON line on stdout. journalctl on the host is the log store. */
export function logEvent(event: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...fields }));
}

export const DEFAULT_FROZEN_CREDIT_ALERT_MS = 6 * 60 * 60 * 1000;
const DEFAULT_SWEEP_MS = 60_000;
const ALERT_LIMIT = 20;

export type FrozenCreditRow = {
  billId: string;
  jobId: string;
  jobStatus: string;
  frozenFen: number;
  billingAuthority: string;
  createdAt: Date;
};

/** Alert payload for a running bill that has held a freeze past the threshold. Null when it is still young. */
export function frozenCreditAlert(row: FrozenCreditRow, nowMs: number, thresholdMs: number): Record<string, unknown> | null {
  if (row.frozenFen <= 0) return null;
  const ageMs = nowMs - row.createdAt.getTime();
  if (ageMs < thresholdMs) return null;
  return {
    event: "frozen_credit_held",
    level: "warn",
    billId: row.billId,
    jobId: row.jobId,
    jobStatus: row.jobStatus,
    frozenFen: row.frozenFen,
    billingAuthority: row.billingAuthority,
    ageMs,
    thresholdMs,
  };
}

export function frozenCreditAlertThresholdMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.BIOGENIUS_FROZEN_CREDIT_ALERT_MS || DEFAULT_FROZEN_CREDIT_ALERT_MS);
  if (!Number.isFinite(raw) || raw < 60_000) return DEFAULT_FROZEN_CREDIT_ALERT_MS;
  return raw;
}

/**
 * Unscoped watchdog pass. GET /api/jobs used to do this for every logged-in
 * poll, which scanned every running job on the request path. Settlement rules
 * stay in tickWatchdog; this only chooses when the pass runs.
 */
export async function sweepWatchdogOnce(): Promise<void> {
  const started = Date.now();
  const { tickWatchdog } = await import("@/lib/billing/watchdog");
  const results = await tickWatchdog();
  const actions: Record<string, number> = {};
  for (const row of results) actions[row.action] = (actions[row.action] ?? 0) + 1;
  logEvent("watchdog_sweep", { jobs: results.length, actions, elapsedMs: Date.now() - started });
  await logStaleFrozenCredits();
}

async function logStaleFrozenCredits(): Promise<void> {
  const thresholdMs = frozenCreditAlertThresholdMs();
  const cutoff = new Date(Date.now() - thresholdMs);
  const { prisma } = await import("@/lib/db");
  const rows = await prisma.taskBill.findMany({
    where: { status: "running", frozenFen: { gt: 0 }, createdAt: { lt: cutoff } },
    select: {
      id: true,
      jobId: true,
      frozenFen: true,
      billingAuthority: true,
      createdAt: true,
      job: { select: { status: true } },
    },
    orderBy: { createdAt: "asc" },
    take: ALERT_LIMIT,
  });
  const now = Date.now();
  for (const row of rows) {
    const alert = frozenCreditAlert(
      {
        billId: row.id,
        jobId: row.jobId,
        jobStatus: row.job.status,
        frozenFen: row.frozenFen,
        billingAuthority: row.billingAuthority,
        createdAt: row.createdAt,
      },
      now,
      thresholdMs,
    );
    if (alert) logEvent(String(alert.event), alert);
  }
  if (rows.length === ALERT_LIMIT) logEvent("frozen_credit_held_truncated", { limit: ALERT_LIMIT, thresholdMs });
}

let timer: ReturnType<typeof setInterval> | null = null;
let ticking = false;

/**
 * In-process sweep for biogenius.service. The separate hpc-poller unit only
 * syncs tianhe-yh jobs (and syncJob already ticks that one job). Running the
 * unscoped pass there as well would open a second SSH status call.
 *
 * Set BIOGENIUS_WATCHDOG_SWEEP=0 to disable this timer or use external in
 * the shared environment to hand it off to the active scheduled-tasks timer.
 */
export function startWatchdogSweep(env: NodeJS.ProcessEnv = process.env): void {
  if (timer) return;
  if (env.NODE_ENV === "test" || env.BIOGENIUS_TEST_MODE === "1") return;
  if (env.BIOGENIUS_WATCHDOG_SWEEP === "0" || env.BIOGENIUS_WATCHDOG_SWEEP === "external") return;
  const configuredMs = Number(env.BIOGENIUS_WATCHDOG_SWEEP_MS || DEFAULT_SWEEP_MS);
  const intervalMs = Number.isSafeInteger(configuredMs) && configuredMs > 0 && configuredMs <= 2_147_483_647
    ? Math.max(15_000, configuredMs)
    : DEFAULT_SWEEP_MS;
  const tick = async () => {
    if (ticking) return;
    ticking = true;
    try {
      await sweepWatchdogOnce();
    } catch (error) {
      logEvent("watchdog_sweep_failed", { message: error instanceof Error ? error.message : String(error) });
    } finally {
      ticking = false;
    }
  };
  void tick();
  timer = setInterval(() => {
    void tick();
  }, intervalMs);
  timer.unref?.();
  logEvent("watchdog_sweep_started", { intervalMs });
}
