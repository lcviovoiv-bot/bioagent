import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "path";
import { PrismaClient } from "@prisma/client";

/**
 * 「上传到云盘 → 让 A1 检查」 的第一环：计划必须真的 pin 上 inputFileIds。
 *
 * 执行侧（staging → 上传换 receipt → /inputs/<alias>）早就是通的，只是没人
 * 把一个 A1 计划和用户的文件绑起来，于是 hasStagedInputs 恒为 false，
 * approvedInputs 恒为 {}。这些用例锁住绑定策略本身，以及"策略没开就不动"。
 */

const testDirectory = mkdtempSync(join(tmpdir(), "a1-input-binding-"));
const dbFile = join(testDirectory, "fixture.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_CHAT_LLM = "0";

const UID = "u-a1-binding";
const PID = "p-a1-binding";

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate", "--accept-data-loss"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: UID,
      nickname: "binding",
      orgName: "x",
      phone: "13900000777",
      wallet: { create: { availableFen: 20000, frozenFen: 0 } },
    },
  });
  await prisma.project.create({ data: { id: PID, userId: UID, name: "binding" } });
  const mk = (name: string, size: number, at: string, kind = "data") => prisma.projectFile.create({
    data: {
      projectId: PID, kind, name, relPath: `${UID}/${PID}/in/${name}`,
      size: BigInt(size), sha256: "a".repeat(64), createdAt: new Date(at),
    },
  });
  await mk("old-counts.tsv", 120, "2026-11-01T00:00:00Z", "counts");
  await mk("sample.vcf", 300, "2026-11-07T02:00:00Z");
  await mk("reads_R1.fastq.gz", 500, "2026-11-07T03:00:00Z", "fastq");
  await mk("results/analysis_steps.tsv", 90, "2026-11-07T04:00:00Z", "output");
  await mk("empty.bed", 0, "2026-11-07T05:00:00Z");
  await prisma.$disconnect();
});

after(async () => {
  const { rm } = await import("node:fs/promises");
  await rm(testDirectory, { recursive: true, force: true }).catch(() => undefined);
});

const file = (name: string, size: number, at: string) => ({  id: name, name, relPath: `u/p/in/${name}`, size: BigInt(size), createdAt: new Date(at),
});

describe("A1 input selection", () => {
  it("is off unless the sealed-inputs policy is configured", async () => {
    const { a1InputBindingEnabled, A1_INPUT_POLICY } = await import("../src/lib/agent/runtime/a1-input-binding");
    delete process.env.BIOGENIUS_A1_DATA_POLICY;
    assert.equal(a1InputBindingEnabled(), false);
    process.env.BIOGENIUS_A1_DATA_POLICY = "something-else";
    assert.equal(a1InputBindingEnabled(), false);
    process.env.BIOGENIUS_A1_DATA_POLICY = A1_INPUT_POLICY;
    assert.equal(a1InputBindingEnabled(), true);
    delete process.env.BIOGENIUS_A1_DATA_POLICY;
  });

  it("prefers the files the request names, newest first otherwise", async () => {
    const { pickA1Inputs } = await import("../src/lib/agent/runtime/a1-input-binding");
    const files = [
      file("a.tsv", 10, "2026-11-01T00:00:00Z"),
      file("b.vcf", 10, "2026-11-02T00:00:00Z"),
      file("c.bed", 10, "2026-11-03T00:00:00Z"),
    ];
    assert.deepEqual(pickA1Inputs(files, "看看 b.vcf").map((f) => f.name), ["b.vcf"]);
    assert.deepEqual(pickA1Inputs(files, "检查我刚上传的数据").map((f) => f.name), ["c.bed", "b.vcf", "a.tsv"]);
  });

  it("skips empty and bookkeeping files, and never truncates to fit the budget", async () => {
    const { pickA1Inputs } = await import("../src/lib/agent/runtime/a1-input-binding");
    const files = [
      file("results/analysis_steps.tsv", 10, "2026-11-04T00:00:00Z"),
      file("empty.bed", 0, "2026-11-05T00:00:00Z"),
      file("big.bam", 90, "2026-11-06T00:00:00Z"),
      file("small.vcf", 20, "2026-11-03T00:00:00Z"),
    ];
    const picked = pickA1Inputs(files, "", { maxBytes: 50, limit: 4 });
    assert.deepEqual(picked.map((f) => f.name), ["small.vcf"]);
  });

  it("caps the number of files an A1 turn ships", async () => {
    const { pickA1Inputs } = await import("../src/lib/agent/runtime/a1-input-binding");
    const files = Array.from({ length: 9 }, (_, i) => file(`f${i}.txt`, 1, `2026-11-0${i + 1}T00:00:00Z`));
    assert.equal(pickA1Inputs(files, "").length, 4);
  });

  it("keeps the goal inside Biomni's 10k budget by trimming the inventory", async () => {
    const { a1ProposalParams, A1_GOAL_MAX_CHARS } = await import("../src/lib/agent/runtime/a1-proposal");
    const recentFiles = Array.from({ length: 20 }, (_, i) => ({
      name: `very-long-sample-name-${i}-${"x".repeat(60)}.vcf`,
      kind: "data",
      sizeBytes: "123456789",
      uploadedAt: "2026-11-07T02:00:00.000Z",
    }));
    const params = a1ProposalParams({
      goal: "检查我刚上传的数据".repeat(800),
      a1ResearchContext: { family: "research", answers: [], cloudDrive: { fileCount: 20, recentFiles, note: "云盘文件清单" } },
    });
    const goal = String(params.goal);
    assert.ok(goal.length <= A1_GOAL_MAX_CHARS, `goal ${goal.length} exceeds the cap`);
    // The persisted context must match what the goal actually carried.
    const persisted = params.a1ResearchContext as { cloudDrive: { fileCount: number; recentFiles: unknown[] } };
    assert.equal(persisted.cloudDrive.fileCount, 20);
    assert.ok(persisted.cloudDrive.recentFiles.length < 20);
  });

  it("keeps only output names the approval freeze accepts", async () => {    const { normalizeA1OutputFiles } = await import("../src/lib/agent/runtime/a1-proposal");
    assert.deepEqual(
      normalizeA1OutputFiles(["deg.tsv", "deg.TSV", "../evil.tsv", "plot.png", "notes.exe", "a".repeat(140) + ".tsv", "con.txt"]),
      ["deg.tsv", "plot.png"],
    );
    assert.deepEqual(normalizeA1OutputFiles("deg.tsv"), []);
  });
});

describe("A1 proposals bind the cloud drive", () => {
  const idsByFile = async () => {
    const { prisma } = await import("../src/lib/db");
    const rows = await prisma.projectFile.findMany({ where: { projectId: PID }, select: { id: true, name: true } });
    return new Map(rows.map((row) => [row.name, row.id]));
  };

  it("pins the newest uploads and tells the agent to read /inputs/", async () => {
    const { bindA1Inputs } = await import("../src/lib/agent/runtime/a1-input-binding");
    const { readFileSync } = await import("node:fs");
    process.env.BIOGENIUS_A1_DATA_POLICY = "sealed-inputs-artifacts-v1";
    try {
      // Drafting a run calls this binding before it seals the spec; the rule
      // itself is what matters here, so it is exercised directly.
      assert.match(readFileSync("src/lib/agent/runtime/a1-proposal.ts", "utf8"), /await bindA1Inputs\(/);
      const params: Record<string, unknown> = { goal: "检查我刚上传的数据" };
      await bindA1Inputs({ projectId: PID, hint: "检查我刚上传的数据", params });
      const ids = await idsByFile();
      // Newest first; the empty file and the analysis_steps bookkeeping table are
      // dropped, and the VCF would never be bound by the generic table/read picker.
      assert.deepEqual(params.inputFileIds, [ids.get("reads_R1.fastq.gz"), ids.get("sample.vcf"), ids.get("old-counts.tsv")]);
      // The sealed-input contract is the A1 controller's job: it appends
      // "Approved read-only input: /inputs/<alias> (sha256 …)" itself, so the
      // proposal must not duplicate it with platform prompt text.
      assert.doesNotMatch(params.goal ?? "", /\/inputs\//);
    } finally {
      delete process.env.BIOGENIUS_A1_DATA_POLICY;
    }
  });

  it("never binds the single-file reviewed tool path", async () => {
    const { bindA1Inputs } = await import("../src/lib/agent/runtime/a1-input-binding");
    process.env.BIOGENIUS_A1_DATA_POLICY = "sealed-inputs-artifacts-v1";
    try {
      for (const params of [
        { execution: "reviewed-upstream-tool", biomniTool: "find_restriction_sites" },
        { execution: "a1", biomniTool: "design_knockout_sgrna" },
      ] as Record<string, unknown>[]) {
        await bindA1Inputs({ projectId: PID, hint: "sample.vcf", params });
        assert.equal(params.inputFileIds, undefined, `unexpected binding for ${JSON.stringify(params)}`);
      }
    } finally {
      delete process.env.BIOGENIUS_A1_DATA_POLICY;
    }
  });

  it("does not extend binding to other kinds while the policy is off", async () => {
    const { bindA1Inputs } = await import("../src/lib/agent/runtime/a1-input-binding");
    delete process.env.BIOGENIUS_A1_DATA_POLICY;
    const params: Record<string, unknown> = { goal: "检查我刚上传的数据" };
    await bindA1Inputs({ projectId: PID, hint: "检查我刚上传的数据", params });
    const ids = await idsByFile();
    // Without the sealed policy a bound plan fails closed, so the generic
    // table/read auto-bind stays as it was and the VCF is left out.
    assert.ok(!(params.inputFileIds ?? []).includes(ids.get("sample.vcf")!));
  });
});
