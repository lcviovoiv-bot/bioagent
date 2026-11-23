import { fundingEpochDigest, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";
const fixtureEnvNames = ["NODE_ENV", "BIOMNI_TEST_MODE", "BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE"] as const;
const originalFixtureEnv = Object.fromEntries(fixtureEnvNames.map((key) => [key, process.env[key]]));
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
// Only authorizes synthetic epochs in this newly owned fixture database.
const fixtureVerifier: FundingEpochVerifier = async (claim) => ({ authorized: true, epochId: claim.epochId, protocol: claim.protocol, authority: claim.authority, scopeJson: claim.scopeJson, evidenceDigest: claim.evidenceDigest });
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { assertNoPlanLayer } from "./support/plan-layer";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { removeTempDir } from "./support/temp-cleanup";
import { join, resolve } from "node:path";

const root = mkdtempSync(join(tmpdir(), "biomni-run-catalog-fastq-"));
const dbFile = join(root, "run-catalog-fastq.db");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.BIOMNI_CHAT_LLM = "0";
process.env.BIOMNI_POLLER_ENABLED = "0";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const U = "u-catalog";
let prisma: typeof import("../src/lib/db").prisma;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: process.env,
    stdio: "inherit",
  });
  // Prisma cannot express the guarded runtime funding/close CHECK constraints,
  // and a drafted run now writes a funding origin at submission time.
  const migrated = new DatabaseSync(dbFile);
  try {
    migrated.exec("BEGIN IMMEDIATE");
    for (const table of ["AgentExecutionGrant", "RuntimeBillingCloseEvidence", "RuntimeBillingCloseIntent", "RuntimeExecutionProvenance", "RuntimeNeverStartedCancelProof", "RuntimeFundingDecision", "RuntimeFundingOrigin", "RuntimeFundingEpoch"]) {
      const count = migrated.prepare(`SELECT count(*) AS n FROM "${table}"`).get();
      assert.equal(Number(count?.n), 0, `refusing to replace nonempty ${table}`);
      migrated.exec(`DROP TABLE "${table}"`);
    }
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_execution_grant.sql"), "utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_closing_seal.sql"), "utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_billing_close_intent.sql"), "utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_execution_provenance.sql"), "utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_never_started_cancel.sql"), "utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_funding_origin.sql"), "utf8"));
    migrated.exec("COMMIT");
  } catch (error) { migrated.exec("ROLLBACK"); throw error; } finally { migrated.close(); }
  setFundingFixtureResolverForTests(async (identity) => ({ epochId: `fixture-${identity.userId}`, options: { testOnlyVerifier: fixtureVerifier } }));

  ({ prisma } = await import("../src/lib/db"));
  const user = await prisma.user.create({
    data: { id: U, nickname: U, orgName: "x", phone: "13900000741", wallet: { create: { availableFen: 200000, frozenFen: 0 } } },
  });
  const project = await prisma.project.create({ data: { userId: user.id, name: "默认项目" } });
  await seedFundingEpoch(user.id, project.id);
});

after(async () => {
  setFundingFixtureResolverForTests(undefined);
  for (const key of fixtureEnvNames) {
    const previous = originalFixtureEnv[key];
    if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
  }
  await prisma?.$disconnect();
  await removeTempDir(root);
});

async function seedFundingEpoch(userId: string, projectId: string) {
  const scopeJson = JSON.stringify({ projectId, userId, version: 1 });
  const evidenceJson = JSON.stringify({ deploymentId: "synthetic-runtime-fixture", inFlightReconciled: true, oldEntrypointsDisabled: true, verificationRecordId: "synthetic-runtime-fixture" });
  const epoch = { epochId: `fixture-${userId}`, protocol: "local-funding-origin-v1" as const, authority: "local" as const, scopeJson, evidenceJson };
  await prisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)", epoch.epochId, epoch.protocol, epoch.authority, scopeJson, evidenceJson, fundingEpochDigest(epoch), "active");
}

async function onlyProject() {
  const project = await prisma.project.findFirst({ where: { userId: U } });
  assert.ok(project);
  return project;
}

describe("catalog runs are usable end to end", () => {
  it("bills one paired FASTQ sample as one sample, not the SKU default", async () => {
    const project = await onlyProject();
    for (const [name, sha] of [
      ["SRR390728_1.fastq", "a1"],
      ["SRR390728_2.fastq", "a2"],
    ] as const) {
      await prisma.projectFile.create({
        data: {
          projectId: project.id,
          kind: "fastq",
          name,
          relPath: `x/${name}`,
          mime: "text/plain",
          size: BigInt(1024),
          sha256: sha,
        },
      });
    }

    const { inferSampleCountFromFastq, pairFastqFiles } = await import("../src/lib/data/fastq");
    // `_1/_2` is one sample; the old SKU default of six would freeze six times
    // the credits for a single library.
    assert.equal(await inferSampleCountFromFastq(project.id), 1);
    const pairs = pairFastqFiles([
      { id: "1", name: "SRR390728_1.fastq.gz", relPath: "x/SRR390728_1.fastq.gz", size: 1 },
      { id: "2", name: "SRR390728_2.fastq.gz", relPath: "x/SRR390728_2.fastq.gz", size: 1 },
      { id: "3", name: "SRR390729.fastq.gz", relPath: "x/SRR390729.fastq.gz", size: 1 },
    ]);
    assert.deepEqual(pairs.map((p) => [p.sample, p.paired]), [["SRR390728", true], ["SRR390729", false]]);
  });

  it("keeps an explicit FASTQ request independent from unrelated tables", async () => {
    const project = await onlyProject();
    const inputDir = join(process.cwd(), "blobs", U, project.id, "in");
    await mkdir(inputDir, { recursive: true });
    await writeFile(join(inputDir, "unrelated_counts.tsv"), "gene\tctrl1\tctrl2\nTp53\t1\t2\n", "utf8");
    await writeFile(join(inputDir, "unrelated_metadata.tsv"), "sample\tgroup\nSRR1\tcontrol\nSRR2\ttreated\n", "utf8");
    await prisma.projectFile.createMany({
      data: [
        { projectId: project.id, kind: "counts", name: "unrelated_counts.tsv", relPath: `${U}/${project.id}/in/unrelated_counts.tsv`, size: 30 },
        { projectId: project.id, kind: "metadata", name: "unrelated_metadata.tsv", relPath: `${U}/${project.id}/in/unrelated_metadata.tsv`, size: 40 },
      ],
    });

    try {
      const { runZhisheng } = await import("../src/lib/agent/engine");
      const result = await runZhisheng({
        query: "不用 counts 表，只用我上传的 FASTQ 做 Bulk RNA-Seq 全流程（质控、比对、定量）",
        userId: U,
      });
      // This suite configures no research model, so the turn must stop at "I read
      // the inputs": it names the reads it found, says it did not start, and
      // leaves no plan card, no run, and no frozen credits behind.
      assert.match(result.reply, /1 个样本的 FASTQ/);
      assert.match(result.reply, /没有可用的科研模型/);
      assert.doesNotMatch(result.reply, /样本对不上/);
      assert.doesNotMatch(result.reply, /起草计划/);
      assert.equal(result.cards.some((c) => c.kind === "plan"), false);
      assert.equal((await prisma.userWallet.findUniqueOrThrow({ where: { userId: U } })).frozenFen, 0);
      await assertNoPlanLayer(prisma);
    } finally {
      await removeTempDir(join(process.cwd(), "blobs", U, project.id));
    }
  });

  it("ships real paired demo reads for the FASTQ pipeline", async () => {
    // Regression guard: the old demo was 4 synthetic records, which aligned but
    // left featureCounts with no pairs ("No paired-end reads were detected").
    const { readFile } = await import("fs/promises");
    const { join } = await import("path");
    for (const name of ["sample_R1.fastq.gz", "sample_R2.fastq.gz"]) {
      const buf = await readFile(join(process.cwd(), "data/demo", name));
      assert.equal(buf[0], 0x1f, `${name} must be gzip`);
      assert.equal(buf[1], 0x8b, `${name} must be gzip`);
      assert.ok(buf.length > 100_000, `${name} must hold tens of thousands of reads`);
    }
    // The reads must be simulated from the same FASTA the Tianhe STAR index was
    // built from (E. coli K-12 MG1655), otherwise every gene counts 0.
    const genome = await readFile(join(process.cwd(), "data/demo/ref/ecoli.fna"), "utf8");
    const bases = genome
      .split("\n")
      .filter((l) => !l.startsWith(">"))
      .join("")
      .replace(/\s/g, "");
    assert.ok(bases.length > 1_000_000, "reference genome must ship with the demo reads");
    const gtf = await readFile(join(process.cwd(), "data/demo/ref/ecoli.gtf"), "utf8");
    assert.ok(gtf.includes("exon"), "reference annotation must ship with the demo reads");
  });
});
