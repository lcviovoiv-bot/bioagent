#!/usr/bin/env npx tsx
/**
 * Seeds a demo user + project + hpc:// dataset and submits a
 * bulk-rnaseq-fastq-v1 plan so a claimable (queued, hpc-agent) job exists.
 *
 * Requires BIOGENIUS_AGENT_PIPELINES to include bulk-rnaseq-fastq-v1
 * (same env the control plane uses). Run from the repo root:
 *   npx tsx scripts/seed-hpc-agent-job.ts
 */
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env" });

/**
 * tsx hoists static imports above the loader, so Prisma Client would construct
 * before DATABASE_URL is present. Use dynamic imports to guarantee ordering.
 */
async function main() {
  const { prisma } = await import("../src/lib/db");
  const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
  await seed(prisma, confirmAndSubmit, createDraftPlan);
  await prisma.$disconnect();
}

async function seed(
  prisma: import("@prisma/client").PrismaClient,
  confirmAndSubmit: typeof import("../src/lib/hpc/jobs").confirmAndSubmit,
  createDraftPlan: typeof import("../src/lib/hpc/jobs").createDraftPlan,
) {
  const UID = process.env.BIOGENIUS_SEED_USER || "agent-demo";
  const PHONE = "13900000177";
  const fastqR1 = process.env.BIOGENIUS_SEED_FASTQ_R1 || "";
  const fastqR2 = process.env.BIOGENIUS_SEED_FASTQ_R2 || "";
  const queue = process.env.BIOGENIUS_SEED_QUEUE || "ft_test";

  const existing = await prisma.user.findUnique({ where: { id: UID } });
  if (!existing) {
    await prisma.user.create({
      data: { id: UID, nickname: UID, orgName: "agent-demo", phone: PHONE },
    });
  }
  await prisma.userWallet.upsert({
    where: { userId: UID },
    create: { userId: UID, availableFen: 500000, frozenFen: 0 },
    update: {},
  });
  const project =
    (await prisma.project.findFirst({ where: { userId: UID } })) ||
    (await prisma.project.create({ data: { userId: UID, name: "agent-demo" } }));

  const dataset = await prisma.dataset.upsert({
    where: { id: "dataset-agent-demo" },
    create: {
      id: "dataset-agent-demo",
      userId: UID,
      projectId: project.id,
      name: "agent-demo-fastq",
      source: "external_path",
      status: "ready",
    },
    update: {},
  });
  if (fastqR1) {
    if (!fastqR1.startsWith("/")) throw new Error("BIOGENIUS_SEED_FASTQ_R1 must be an absolute HPC path");
    const pairs: Array<[string, string, string]> = [
      [fastqR1, "obj-r1", "R1.fastq"],
      ...(fastqR2 ? [[fastqR2, "obj-r2", "R2.fastq"] as [string, string, string]] : []),
    ];
    for (const [uri, id, suffix] of pairs) {
      await prisma.datasetObject.upsert({
        where: { id: `obj-real-${suffix}` },
        create: {
          id: `obj-real-${suffix}`,
          datasetId: dataset.id,
          name: suffix,
          uri: `hpc://${uri}`,
          kind: "fastq",
          sizeBytes: 0,
          sha256: "",
          status: "registered",
        },
        update: { uri: `hpc://${uri}` },
      });
    }
    // Remove the fake demo objects so only real FASTQ paths are staged.
    await prisma.datasetObject.deleteMany({
      where: { datasetId: dataset.id, id: { in: ["obj-demo_R1.fastq", "obj-demo_R2.fastq"] } },
    });
  } else {
    for (const name of ["demo_R1.fastq", "demo_R2.fastq"]) {
      await prisma.datasetObject.upsert({
        where: { id: `obj-${name}` },
        create: {
          id: `obj-${name}`,
          datasetId: dataset.id,
          name,
          uri: `hpc:///data/agent-demo/${name}`,
          kind: "fastq",
          sizeBytes: 2048,
          sha256: "0".repeat(64),
          status: "registered",
        },
        update: {},
      });
    }
  }

  const prior = await prisma.analysisPlan.findFirst({
    where: { projectId: project.id, userId: UID, pipelineId: "bulk-rnaseq-fastq-v1" },
  });
  const planId = prior?.id || null;
  const plan = planId
    ? await prisma.analysisPlan.findUniqueOrThrow({ where: { id: planId } })
    : await createDraftPlan({
        userId: UID,
        projectId: project.id,
        pipelineId: "bulk-rnaseq-fastq-v1",
        sampleCount: 1,
        params: { queue },
      });
  await prisma.analysisPlan.update({
    where: { id: plan.id },
    data: { status: "draft", workflowStage: "confirm" },
  });

  const job = await confirmAndSubmit(plan.id, UID, { useDemoData: false });
  console.log(
    JSON.stringify(
      {
        jobId: job.id,
        pipelineId: job.pipelineId,
        adapter: job.adapter,
        status: job.status,
        externalId: job.externalId,
        claimable: job.adapter === "hpc-agent" && job.status === "queued" && !job.agentLeaseToken,
      },
      null,
      2,
    ),
  );
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
