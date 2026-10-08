#!/usr/bin/env npx tsx
/**
 * Wallet freeze invariant: UserWallet.frozenFen == sum of running local
 * TaskBill.frozenFen.
 *
 *   npx tsx scripts/check-wallet-freeze-invariant.ts --dry-run
 *   npx tsx scripts/check-wallet-freeze-invariant.ts --apply
 *
 * --dry-run (default) prints drifts and exits 1 when any wallet is off.
 * --apply releases orphan freezes back to available and writes a WalletLedger
 * row (kind `release`). It does not invent freezes for a shortfall.
 */
import { config as loadEnv } from "dotenv";

loadEnv({ path: ".env" });

async function main() {
  const apply = process.argv.includes("--apply");
  const dryRun = process.argv.includes("--dry-run");
  if (apply && dryRun) {
    console.error("pass only one of --dry-run or --apply");
    process.exit(2);
  }
  const { releaseOrphanFreezes, walletFreezeDrifts } = await import("../src/lib/billing/freeze-invariant");
  if (!apply) {
    const drifts = await walletFreezeDrifts();
    if (!drifts.length) {
      console.log("wallet freeze invariant holds");
      return;
    }
    for (const drift of drifts) {
      console.log(
        `user ${drift.userId} frozen=${drift.walletFrozenFen} openBills=${drift.openBillFrozenFen} orphan=${drift.orphanFen} shortfall=${drift.shortfallFen}`,
      );
    }
    console.error(`${drifts.length} wallet(s) break the freeze invariant (dry-run, no writes)`);
    process.exitCode = 1;
    return;
  }
  const { before, released, after } = await releaseOrphanFreezes();
  for (const row of released) {
    console.log(`released user ${row.userId} orphanFen=${row.releasedFen}`);
  }
  if (!before.length) console.log("wallet freeze invariant holds");
  if (after.length) {
    for (const drift of after) {
      console.error(
        `still off: user ${drift.userId} frozen=${drift.walletFrozenFen} openBills=${drift.openBillFrozenFen} orphan=${drift.orphanFen} shortfall=${drift.shortfallFen}`,
      );
    }
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    const { prisma } = await import("../src/lib/db");
    await prisma.$disconnect();
  });
