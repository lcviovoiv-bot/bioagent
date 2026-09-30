import { config } from "dotenv";
config({ path: ".env" });
async function main() {
  const { syncJob } = await import("../src/lib/hpc/jobs");
  const job = await syncJob(process.argv[2]);
  console.log(JSON.stringify({ id: job.id, adapter: job.adapter, status: job.status, externalId: job.externalId, error: job.error }, null, 2));
  process.exit(0);
}
main().catch((e) => { console.error("SYNC_FAIL:", e?.message || e); process.exit(1); });
