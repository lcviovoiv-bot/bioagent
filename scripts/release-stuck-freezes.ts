/**
 * Release Prisma-wallet credits stuck on terminal (or orphaned SKU) jobs.
 *
 * Dry-run is the default and writes nothing. Do not point this at production
 * until you have copied the SQLite file. See deploy/tencent-cloud/README.md
 * ("解冻遗留积分").
 *
 *   npx tsx scripts/release-stuck-freezes.ts
 *   npx tsx scripts/release-stuck-freezes.ts --apply
 *   npx tsx scripts/release-stuck-freezes.ts --include-orphaned
 *   npx tsx scripts/release-stuck-freezes.ts --database file:/opt/biogenius/app/prisma/dev.db
 */
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

type Args = { apply: boolean; includeOrphaned: boolean; database?: string };

function parseArgs(argv: string[]): Args {
  const args: Args = { apply: false, includeOrphaned: false };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--apply") args.apply = true;
    else if (token === "--include-orphaned") args.includeOrphaned = true;
    else if (token === "--database") {
      const value = argv[++i];
      if (!value) throw new Error("--database needs a Prisma URL (file:...)");
      args.database = value;
    } else if (token === "--help" || token === "-h") {
      console.log("usage: tsx scripts/release-stuck-freezes.ts [--database file:...] [--include-orphaned] [--apply]");
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${token}`);
    }
  }
  return args;
}

function printPlan(plan: {
  candidates: Array<{
    userId: string;
    nickname: string;
    jobId: string;
    jobStatus: string;
    mode: string;
    closer?: string;
    frozenFen: number;
    chargeFen: number | null;
    releaseFen: number | null;
    orphaned: boolean;
  }>;
  skipped: Array<{ userId: string; jobId: string; reason: string; frozenFen: number }>;
  totals: { users: number; frozenFen: number; chargeFen: number; releaseFen: number; pendingRuntimeBills: number };
}): void {
  console.log(`${plan.candidates.length} bill(s) would be closed across ${plan.totals.users} user(s).`);
  console.log(
    `frozen ${plan.totals.frozenFen} fen, charge ${plan.totals.chargeFen} fen, release ${plan.totals.releaseFen} fen.`,
  );
  if (plan.totals.pendingRuntimeBills) {
    console.log(`${plan.totals.pendingRuntimeBills} runtime bill(s) require close evidence to determine the charge and release.`);
  }
  for (const row of plan.candidates) {
    console.log(
      [
        row.orphaned ? "orphan" : "terminal",
        `user=${row.userId}`,
        `name=${row.nickname}`,
        `job=${row.jobId}`,
        `status=${row.jobStatus}`,
        `mode=${row.mode}`,
        `closer=${row.closer ?? "wallet"}`,
        `frozen=${row.frozenFen}`,
        `charge=${row.chargeFen ?? "pending_close_evidence"}`,
        `release=${row.releaseFen ?? "pending_close_evidence"}`,
      ].join(" "),
    );
  }
  const skippedHold = plan.skipped.filter((row) => row.reason !== "still_open");
  if (skippedHold.length) {
    console.log(`${skippedHold.length} open freeze(s) skipped (not this ledger):`);
    for (const row of skippedHold) {
      console.log(`skip user=${row.userId} job=${row.jobId} frozen=${row.frozenFen} reason=${row.reason}`);
    }
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.database) process.env.DATABASE_URL = args.database;
  else if (!process.env.DATABASE_URL && existsSync(".env")) process.loadEnvFile(".env");
  const { planStuckFreezeRelease, applyStuckFreezeRelease } = await import("../src/lib/billing/release-stuck-freezes");
  const plan = await planStuckFreezeRelease({ includeOrphaned: args.includeOrphaned });
  printPlan(plan);
  if (!args.apply) {
    console.log("dry-run: no wallet rows were written. Pass --apply to settle/forfeit these bills.");
    return;
  }
  if (plan.candidates.length === 0) {
    console.log("apply: nothing to do.");
    return;
  }
  const result = await applyStuckFreezeRelease(plan.candidates);
  console.log(`applied ${result.applied.length}, failed ${result.failed.length}.`);
  for (const row of result.failed) console.error(`failed job=${row.jobId} bill=${row.billId} ${row.error}`);
  if (result.failed.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
