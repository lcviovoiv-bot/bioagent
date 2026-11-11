import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import { mkdir, rm, writeFile } from "fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "path";
import { PrismaClient } from "@prisma/client";

/**
 * 「上传到云盘后让 BioAgent 检查刚上传的数据」 used to fail twice:
 *
 *  - the chat tool `list_uploaded_files` only reached tables / PDFs / reads /
 *    Office / BAM, so a freshly uploaded VCF (or BED/GTF/FASTA/H5AD…) was not
 *    listed and the model reported that no such file existed;
 *  - the A1 research context carried only five filename buckets, so the
 *    sandboxed agent (which mounts nothing from the drive) concluded the data
 *    never arrived.
 *
 * These tests pin both halves of the fix: the newest upload is always listed,
 * and the drive inventory travels with the proposal — as metadata only.
 */

const testDirectory = mkdtempSync(join(tmpdir(), "a1-drive-inventory-"));
const dbFile = join(testDirectory, "fixture.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;

const UID = "u-drive-inventory";
const PID = "p-drive-inventory";
const BLOBS = join(process.cwd(), "blobs", UID, PID, "in");
const VCF = "##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\nchr1\t100\trs1\tA\tG\n";

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const fixture = new DatabaseSync(dbFile);
  fixture.exec("PRAGMA user_version=0");
  fixture.close();
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate", "--accept-data-loss"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });

  await mkdir(BLOBS, { recursive: true });
  await writeFile(join(BLOBS, "sample.vcf"), VCF, "utf8");

  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: UID,
      nickname: "drive",
      orgName: "x",
      phone: "13900000799",
      wallet: { create: { availableFen: 20000, frozenFen: 0 } },
    },
  });
  await prisma.project.create({ data: { id: PID, userId: UID, name: "drive" } });
  await prisma.projectFile.create({
    data: {
      projectId: PID,
      kind: "data",
      name: "sample.vcf",
      relPath: `${UID}/${PID}/in/sample.vcf`,
      size: BigInt(VCF.length),
      sha256: "a".repeat(64),
      createdAt: new Date("2026-11-07T02:00:00Z"),
    },
  });
  await prisma.$disconnect();
});

after(async () => {
  // The Prisma client singleton in src/lib/db.ts keeps the SQLite handle open on
  // Windows, so removing the fixture database is best-effort.
  await rm(testDirectory, { recursive: true, force: true }).catch(() => undefined);
  await rm(join(process.cwd(), "blobs", UID), { recursive: true, force: true }).catch(() => undefined);
});

describe("cloud-drive uploads are visible to the agent", () => {
  it("lists a just-uploaded file whose type has no dedicated filter", async () => {
    const { runDataTool } = await import("../src/lib/agent/data-tools");
    const listed = await runDataTool("list_uploaded_files", "{}", { projectId: PID });
    assert.match(listed, /项目共 1 个文件/);
    assert.match(listed, /sample\.vcf/, `expected the new upload in the listing, got:\n${listed}`);
  });

  it("keeps the inventory as a hint, not as staged bytes", async () => {
    const { a1ProposalParams } = await import("../src/lib/agent/runtime/a1-proposal");
    const params = a1ProposalParams({
      goal: "检查我刚上传的数据",
      a1ResearchContext: {
        cloudDrive: {
          fileCount: 1,
          recentFiles: [{ name: "sample.vcf", kind: "data", relPath: `${UID}/${PID}/in/sample.vcf`, sizeBytes: "78", uploadedAt: "2026-11-07T02:00:00.000Z" }],
          note: "云盘文件清单（仅元数据）",
        },
      },
    });
    assert.equal(params.execution, "a1");
    assert.match(params.goal, /sample\.vcf/);
    assert.match(params.goal, /云盘文件清单/);
    assert.ok(params.goal.length < 10_000, "the proposal goal must stay inside the A1 cap");
  });

  it("still refuses an oversized goal", async () => {
    const { a1ProposalParams } = await import("../src/lib/agent/runtime/a1-proposal");
    assert.throws(() => a1ProposalParams({ goal: "x".repeat(10_001) }), /a1_proposal_goal_invalid/);
  });
});
