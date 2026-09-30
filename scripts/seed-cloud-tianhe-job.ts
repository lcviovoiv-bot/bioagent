#!/usr/bin/env npx tsx
/**
 * Cloud -> Tianhe production link seed.
 *
 * Same shape as scripts/seed-hpc-agent-job.ts but binds the hpc:/// dataset
 * objects into the plan params, which stageInputs() requires. Without
 * params.datasetObjectIds confirmAndSubmit() raises MissingInputError.
 *
 * Usage (from /opt/biogenius/app):
 *   BIOGENIUS_SEED_FASTQ_R1=/abs/hpc/path_R1.fastq.gz \
 *   BIOGENIUS_SEED_FASTQ_R2=/abs/hpc/path_R2.fastq.gz \
 *   tsx scripts/seed-cloud-tianhe-job.ts
 */
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env" });

async function main() {
  const { prisma } = await import("../src/lib/db");
  const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");

  const UID = process.env.BIOGENIUS_SEED_USER || "agent-demo";
  const PHONE = "13900000177";
  const fastqR1 = process.env.BIOGENIUS_SEED_FASTQ_R1 || "";
  const fastqR2 = process.env.BIOGENIUS_SEED_FASTQ_R2 || "";
  const queue = process.env.BIOGENIUS_SEED_QUEUE || "ft_test";

  if (!fastqR1.startsWith("/")) {
    throw new Error("BIOGENIUS_SEED_FASTQ_R1 must be an absolute HPC path");
  }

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

  const pairs: Array<[string, string]> = [
    [fastqR1, "R1.fastq"],
    ...(fastqR2 ? [[fastqR2, "R2.fastq"] as [string, string]] : []),
  ];
  const objectIds: string[] = [];
  for (const [uri, suffix] of pairs) {
    const id = `obj-real-${suffix}`;
    objectIds.push(id);
    await prisma.datasetObject.upsert({
      where: { id },
      create: {
        id,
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

  const plan = await createDraftPlan({
    userId: UID,
    projectId: project.id,
    pipelineId: "bulk-rnaseq-fastq-v1",
    sampleCount: 1,
    params: { queue, datasetObjectIds: objectIds },
  });
  await prisma.analysisPlan.update({
    where: { id: plan.id },
    data: { status: "draft", workflowStage: "confirm", paramsJson: JSON.stringify({ queue, datasetObjectIds: objectIds }) },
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
  process.exit(1);
});
