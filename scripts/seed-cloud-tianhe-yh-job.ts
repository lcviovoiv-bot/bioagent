#!/usr/bin/env npx tsx
/**
 * Tianhe-yh (VPN 直连) E2E seed。
 *
 * 与 seed-cloud-tianhe-job.ts（hpc-agent 用 hpc:// 外部路径）不同：
 * tianhe-yh 走 SSH 网关 stage-in，输入必须真实落在云端对象存储。
 * 本脚本把 /opt/biogenius/tmp-seed 下的真实 FASTQ 放入对象存储，
 * 绑定 datasetObject 后经 createDraftPlan + confirmAndSubmit 提交，
 * 由 TianheYhAdapter 经 VPN SOCKS5 隧道 yhbatch 到天河 ln2。
 *
 * Usage (from /opt/biogenius/app):
 *   BIOGENIUS_SEED_FASTQ_DIR=/opt/biogenius/tmp-seed npx tsx scripts/seed-cloud-tianhe-yh-job.ts
 */
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env" });
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

async function main() {
  const { prisma } = await import("../src/lib/db");
  const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
  const { putObjectBytes } = await import("../src/lib/object-store");

  const UID = process.env.BIOGENIUS_SEED_USER || "agent-demo";
  const PHONE = "13900000177";
  const dir = process.env.BIOGENIUS_SEED_FASTQ_DIR || "/opt/biogenius/tmp-seed";
  const queue = process.env.BIOGENIUS_SEED_QUEUE || "ft_test";

  const files: Array<[string, string]> = [
    [`${dir}/SRR9622740_R1.fastq.gz`, "SRR9622740_R1.fastq.gz"],
    [`${dir}/SRR9622740_R2.fastq.gz`, "SRR9622740_R2.fastq.gz"],
  ];

  const existing = await prisma.user.findUnique({ where: { id: UID } });
  if (!existing) {
    await prisma.user.create({ data: { id: UID, nickname: UID, orgName: "agent-demo", phone: PHONE } });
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
    where: { id: "dataset-tianhe-yh-demo" },
    create: {
      id: "dataset-tianhe-yh-demo",
      userId: UID,
      projectId: project.id,
      name: "tianhe-yh-demo-fastq",
      source: "upload",
      status: "ready",
    },
    update: {},
  });

  const objectIds: string[] = [];
  for (const [abs, name] of files) {
    const buf = await readFile(abs);
    const sha = createHash("sha256").update(buf).digest("hex");
    const key = `agent-demo/${name}`;
    await putObjectBytes(key, buf);
    const id = `obj-yh-${name.replace(/[^a-zA-Z0-9]/g, "_")}`;
    objectIds.push(id);
    await prisma.datasetObject.upsert({
      where: { id },
      create: {
        id,
        datasetId: dataset.id,
        name,
        uri: `bgostore://${key}`,
        kind: "fastq",
        sizeBytes: buf.length,
        sha256: sha,
        status: "registered",
      },
      update: { uri: `bgostore://${key}`, sizeBytes: buf.length, sha256: sha },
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
    data: {
      status: "draft",
      workflowStage: "confirm",
      paramsJson: JSON.stringify({ queue, datasetObjectIds: objectIds }),
    },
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
