import { config } from "dotenv";
config({ path: ".env" });
async function main() {
  const { prisma } = await import("../src/lib/db");
  const job = await prisma.job.findUnique({ where: { id: process.argv[2] } });
  console.log(JSON.stringify({ id: job?.id, adapter: job?.adapter, status: job?.status, externalId: job?.externalId, error: job?.error }, null, 2));
  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
