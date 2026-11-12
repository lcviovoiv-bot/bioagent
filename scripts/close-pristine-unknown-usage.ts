/**
 * Close Biomni usage runs stuck in `execution_unknown` with pristine provenance.
 *
 * Dry-run is the default and writes nothing. A run is closed only when every
 * local check holds: cancel intent recorded, usage bill all-zero with no wallet
 * ledger row, no live lease, no grant claim / execution id, no tool or artifact
 * or outcome receipt, and the unknown outcome is at least 24 hours old.
 * Settlement is `closeRuntimeBilling` -> `settleMeasuredRuntimeUsage` at 0 fen.
 * Provenance stays `pristine`. Wallet balances are not read for money and not written.
 *
 * Copy the SQLite file first. Do not point --apply at production until the
 * dry-run lists only the rows you intend to close.
 *
 *   cd /opt/biogenius/app
 *   ts=$(date +%Y%m%d-%H%M%S)
 *   mkdir -p /opt/biogenius/backups
 *   gzip -c prisma/dev.db > /opt/biogenius/backups/pre-pristine-unknown-${ts}.db.gz
 *   sudo -u biogenius env BIOGENIUS_A1_GATE=biomni \
 *     DATABASE_URL="file:/opt/biogenius/app/prisma/dev.db" \
 *     npx tsx scripts/close-pristine-unknown-usage.ts
 *   sudo -u biogenius env BIOGENIUS_A1_GATE=biomni \
 *     DATABASE_URL="file:/opt/biogenius/app/prisma/dev.db" \
 *     npx tsx scripts/close-pristine-unknown-usage.ts --apply
 *
 * The running worker does not need a new build. This script talks to the
 * database from the checkout that contains it. Leave the pinned worker in
 * place until that image is deliberately upgraded.
 */
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

type Args = { apply: boolean; database?: string; runs: string[] };

function parseArgs(argv: string[]): Args {
  const args: Args = { apply: false, runs: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--apply") args.apply = true;
    else if (token === "--database") {
      const value = argv[++i];
      if (!value) throw new Error("--database needs a Prisma URL (file:...)");
      args.database = value;
    } else if (token === "--run") {
      const value = argv[++i];
      if (!value) throw new Error("--run needs an AgentRun id");
      args.runs.push(value);
    } else if (token === "--help" || token === "-h") {
      console.log("usage: tsx scripts/close-pristine-unknown-usage.ts [--database file:...] [--run id] [--apply]");
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${token}`);
    }
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.database) process.env.DATABASE_URL = args.database;
  else if (!process.env.DATABASE_URL && existsSync(".env")) process.loadEnvFile(".env");
  const { planPristineUnknownUsageCloses, applyPristineUnknownUsageClose } = await import("../src/lib/agent/runtime/pristine-unknown-usage-close");
  const { a1GateMode } = await import("../src/lib/agent/a1/gate-mode");
  const planned = await planPristineUnknownUsageCloses();
  const selected = args.runs.length === 0 ? planned : planned.filter((row) => args.runs.includes(row.runId));
  const missing = args.runs.filter((id) => !planned.some((row) => row.runId === id));
  for (const id of missing) console.log(`refused run=${id} reason=not_in_candidate_set`);
  for (const row of selected) {
    if (row.ok && row.alreadySettled) console.log(`already-settled run=${row.runId} job=${row.jobId} bill=${row.billId}`);
    else if (row.ok) console.log(`eligible run=${row.runId} job=${row.jobId} bill=${row.billId}`);
    else console.log(`refused run=${row.runId} reason=${row.reason}`);
  }
  const actionable = selected.filter((row) => row.ok && !row.alreadySettled);
  if (!args.apply) {
    console.log(`dry-run: ${actionable.length} run(s) would be cancelled and settled at 0 fen. No rows were written. Pass --apply to close them.`);
    if (missing.length) process.exitCode = 1;
    return;
  }
  if (a1GateMode() !== "biomni") {
    console.error("refusing apply: BIOGENIUS_A1_GATE must be biomni. No rows were written.");
    process.exitCode = 1;
    return;
  }
  if (actionable.length === 0) {
    console.log("apply: nothing to do.");
    if (missing.length) process.exitCode = 1;
    return;
  }
  let failed = 0;
  for (const row of actionable) {
    const result = await applyPristineUnknownUsageClose(row.runId);
    if (result.ok) console.log(`applied run=${result.runId} job=${result.jobId} bill=${result.billId} actualFen=0`);
    else {
      failed += 1;
      console.error(`failed run=${row.runId} reason=${result.reason}`);
    }
  }
  if (failed || missing.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
