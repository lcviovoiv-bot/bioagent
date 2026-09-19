#!/usr/bin/env npx tsx
/**
 * External reference data end-to-end test for the local pipelines.
 *
 * Downloads (see data/external-test, gitignored) come from public GitHub
 * datasets:
 *  - airway_rawcounts.csv / airway_metadata.csv — Himes et al. 2014 airway
 *    smooth muscle RNA-seq (GEO GSE52777), 8 samples, control vs treated.
 *  - TESTX_R1/R2.fastq.gz — hartwigmedical/testdata 100k-read HiSeq pairs.
 *
 * Flows exercised through the real DB + jobs layer (own throwaway sqlite):
 *  1. bulk-rnaseq-v1      real counts+metadata → deg.tsv / volcano.svg / report.md
 *  2. plot-agent-v1       the real DEG output chained as volcano input
 *  3. bulk-rnaseq-fastq-v1 real FASTQ.GZ pairs → lite QC/counts
 */
process.env.RNASEQ_LOCAL_LITE = "1";
import { config as loadEnv } from "dotenv";
import { rm } from "fs/promises";
import { join } from "path";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { writeBlob } from "../src/lib/files";
import { createDraftPlan, confirmAndSubmit, syncJob, ensureProject } from "../src/lib/hpc/jobs";
import { readFileSync } from "fs";

const dbFile = "prisma/external-data-test.db";
process.env.DATABASE_URL = "file:./external-data-test.db";
loadEnv({ path: ".env" });

const dataDir = process.argv[2] || "data/external-test";
const uid = "u-external-data";

function csvToTsv(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => l.replace(/,/g, "\t"))
    .join("\n") + "\n";
}

async function waitDone(jobId: string): Promise<{ status: string }> {
  let job = { status: "queued" };
  for (let i = 0; i < 160; i++) {
    await new Promise((r) => setTimeout(r, 250));
    job = await syncJob(jobId);
    if (["completed", "failed", "cancelled", "paused_forfeit"].includes(job.status)) return job;
  }
  return job;
}

async function main() {
  await rm(dbFile.replace("file:./", "prisma/"), { force: true });
  await rm(dbFile.replace("file:./", "prisma/") + "-journal", { force: true });
  await rm("prisma/external-data-test.db", { force: true }).catch(() => undefined);
  await rm("prisma/external-data-test.db-journal", { force: true }).catch(() => undefined);
  await rm(join("blobs", uid), { recursive: true, force: true });

  const { execSync } = await import("child_process");
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: "file:./external-data-test.db" },
    stdio: "inherit",
  });

  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: uid,
      nickname: "外部数据测试",
      orgName: "external",
      phone: "13900000099",
      wallet: { create: { availableFen: 1_000_000, frozenFen: 0 } },
    },
  });
  const project = await ensureProject(uid);

  // ---- stage external inputs as real ProjectFile rows ----
  const countsText = csvToTsv(readFileSync(join(dataDir, "airway_rawcounts.csv"), "utf8"));
  const metaLines = readFileSync(join(dataDir, "airway_metadata.csv"), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const metaHeader = metaLines[0].split(",");
  const si = metaHeader.indexOf("id");
  const gi = metaHeader.indexOf("dex");
  assert.ok(si >= 0 && gi >= 0, "airway metadata must have id + dex columns");
  const metaText =
    "sample\tgroup\n" +
    metaLines
      .slice(1)
      .map((l) => {
        const cols = l.split(",");
        return `${cols[si]}\t${cols[gi]}`;
      })
      .join("\n") +
    "\n";

  async function registerFile(name: string, kind: string, buf: Buffer, sha: (b: Buffer) => string) {
    const rel = join(uid, project.id, "in", name);
    await writeBlob([uid, project.id, "in", name], buf);
    return prisma.projectFile.create({
      data: {
        projectId: project.id,
        kind,
        name,
        relPath: rel,
        mime: "application/octet-stream",
        size: buf.length,
        sha256: sha(buf),
        uploadMethod: "direct",
      },
    });
  }

  const { createHash } = await import("crypto");
  const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  const countsFile = await registerFile("counts.tsv", "counts", Buffer.from(countsText, "utf8"), sha256);
  const metaFile = await registerFile("metadata.tsv", "metadata", Buffer.from(metaText, "utf8"), sha256);
  const fq1 = await registerFile("TESTX_R1.fastq.gz", "fastq", readFileSync(join(dataDir, "TESTX_R1.fastq.gz")), sha256);
  const fq2 = await registerFile("TESTX_R2.fastq.gz", "fastq", readFileSync(join(dataDir, "TESTX_R2.fastq.gz")), sha256);
  console.log(`staged: counts=${countsFile.size}B meta=${metaFile.size}B fastq=${fq1.size}/${fq2.size}B`);

  // ---- 1. bulk-rnaseq-v1 on real airway counts ----
  const plan1 = await createDraftPlan({
    userId: uid,
    projectId: project.id,
    pipelineId: "bulk-rnaseq-v1",
    params: { inputFileIds: [countsFile.id, metaFile.id], treatGroup: "treated", ctrlGroup: "control" },
    sampleCount: 8,
  });
  const job1 = await confirmAndSubmit(plan1.id, uid, {});
  const done1 = await waitDone(job1.id);
  assert.equal(done1.status, "completed", `bulk-rnaseq-v1 should complete, got ${JSON.stringify(done1)}`);
  const outDir1 = join("blobs", uid, project.id, job1.id, "out");
  const degText = readFileSync(join(outDir1, "deg.tsv"), "utf8");
  const degRows = degText.trim().split("\n").slice(1);
  const sigRows = degRows.filter((l) => {
    const [gene, , log2fc, , padj] = l.split("\t");
    return Boolean(gene) && Math.abs(Number(log2fc)) >= 1 && Number(padj) < 0.05;
  });
  assert.ok(degRows.length > 1000, `expected thousands of genes, got ${degRows.length}`);
  assert.ok(sigRows.length > 0, "real data must yield significant DE genes");
  assert.ok(readFileSync(join(outDir1, "volcano.svg")).length > 1000, "volcano.svg must be non-trivial");
  const top = degRows
    .map((l) => l.split("\t"))
    .sort((a, b) => Math.abs(Number(b[2])) - Math.abs(Number(a[2])))
    .slice(0, 5)
    .map((c) => `${c[0]}(log2FC=${Number(c[2]).toFixed(2)},padj=${Number(c[4]).toExponential(1)})`)
    .join(", ");
  console.log(`[bulk-rnaseq-v1] OK genes=${degRows.length} sig=${sigRows.length} top: ${top}`);

  // ---- 2. plot-agent-v1 on the real DEG output (chained) ----
  const degFile = await registerFile(
    "airway_deg.tsv",
    "table",
    Buffer.from(degText, "utf8"),
    sha256,
  );
  const plan2 = await createDraftPlan({
    userId: uid,
    projectId: project.id,
    pipelineId: "plot-agent-v1",
    params: { inputFileIds: [degFile.id], kind: "volcano" },
    sampleCount: 1,
  });
  const job2 = await confirmAndSubmit(plan2.id, uid, {});
  const done2 = await waitDone(job2.id);
  assert.equal(done2.status, "completed", `plot-agent-v1 should complete, got ${JSON.stringify(done2)}`);
  const outDir2 = join("blobs", uid, project.id, job2.id, "out");
  const svg = readFileSync(join(outDir2, "volcano.svg"), "utf8");
  assert.ok(svg.includes("<svg") && svg.length > 1000, "volcano svg must render");
  console.log(`[plot-agent-v1] OK volcano.svg=${svg.length}B from real DEG table`);

  // ---- 3. bulk-rnaseq-fastq-v1 lite QC on real FASTQ.GZ ----
  const plan3 = await createDraftPlan({
    userId: uid,
    projectId: project.id,
    pipelineId: "bulk-rnaseq-fastq-v1",
    params: { inputFileIds: [fq1.id, fq2.id] },
    sampleCount: 1,
  });
  const job3 = await confirmAndSubmit(plan3.id, uid, {});
  const done3 = await waitDone(job3.id);
  assert.equal(done3.status, "completed", `bulk-rnaseq-fastq-v1 should complete, got ${JSON.stringify(done3)}`);
  const outDir3 = join("blobs", uid, project.id, job3.id, "out");
  const qc = readFileSync(join(outDir3, "counts.txt"), "utf8");
  assert.ok(qc.length > 0, "counts.txt must exist");
  console.log(`[bulk-rnaseq-fastq-v1] OK lite counts.txt=${qc.length}B from real FASTQ.GZ`);

  const wallet = await prisma.userWallet.findUnique({ where: { userId: uid } });
  console.log(`[billing] availableFen=${wallet?.availableFen} frozenFen=${wallet?.frozenFen}`);
  await prisma.$disconnect();

  await rm(join("blobs", uid), { recursive: true, force: true }).catch(() => undefined);
  await rm("prisma/external-data-test.db", { force: true }).catch(() => undefined);
  await rm("prisma/external-data-test.db-journal", { force: true }).catch(() => undefined);
  console.log("ALL EXTERNAL-DATA FLOWS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
