/**
 * One-shot refresh of Tianhe SSH jobs. Production also starts an in-process
 * poller from src/instrumentation.ts when HPC_ADAPTER=tianhe-yh.
 *
 *   npx tsx scripts/poll-tianhe-jobs.ts
 */
import { pollSshHpcJobs } from "../src/lib/hpc/ssh-poller";

async function main() {
  const results = await pollSshHpcJobs();
  console.log(JSON.stringify({ polled: results.length, results }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
