import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import { PrismaClient } from "@prisma/client";

const dbUrl = "file:./plan-catalog-fastq.db";
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_CHAT_LLM = "0";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const U = "u-catalog";
let session = "";

function call(
  handler: (req: Request) => Promise<Response>,
  url: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  return handler(
    new Request(url, {
      method: init.method || "GET",
      headers: { "Content-Type": "application/json", "x-user-id": U, "x-auth-token": session },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    }),
  );
}

async function draftPlan(body: Record<string, unknown>) {
  const { POST } = await import("../src/app/api/plans/route");
  return call(POST, "http://localhost/api/plans", { method: "POST", body });
}

before(async () => {
  await import("fs/promises").then((m) =>
    m.rm("prisma/plan-catalog-fastq.db", { force: true }).catch(() => undefined),
  );
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });

  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: U,
      nickname: U,
      orgName: "x",
      phone: "13900000741",
      wallet: { create: { availableFen: 200000, frozenFen: 0 } },
    },
  });
  await prisma.$disconnect();

  const auth = await import("../src/lib/auth");
  session = await auth.createUserSession(U);
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/plan-catalog-fastq.db").catch(() => undefined);
});

describe("catalog drafts are usable end to end", () => {
  it("gives a threadless catalog draft its own conversation", async () => {
    // The right-rail 服务目录 posts without a conversationId. Without an owned
    // thread the plan could never be locked and 批准 stayed disabled forever.
    const res = await draftPlan({ pipelineId: "bulk-rnaseq-fastq-v1" });
    assert.equal(res.status, 200);
    const { plan } = (await res.json()) as { plan: { id: string; conversationId?: string | null } };
    assert.ok(plan.conversationId, "catalog draft must be attached to a conversation");

    // Locking works without any chat round-trip.
    const { POST: lockPost } = await import("../src/app/api/plans/[id]/lock/route");
    const locked = await lockPost(
      new Request(`http://localhost/api/plans/${plan.id}/lock`, {
        method: "POST",
        headers: { "x-user-id": U, "x-auth-token": session },
      }),
      { params: Promise.resolve({ id: plan.id }) },
    );
    assert.equal(locked.status, 200);
  });

  it("attaching an orphan plan is idempotent", async () => {
    const prisma = new PrismaClient();
    const project = await prisma.project.findFirst({ where: { userId: U } });
    assert.ok(project);
    const orphan = await prisma.analysisPlan.create({
      data: { userId: U, projectId: project.id, pipelineId: "bulk-rnaseq-fastq-v1", status: "draft" },
    });
    await prisma.$disconnect();

    const { POST } = await import("../src/app/api/plans/[id]/attach-conversation/route");
    const attach = () =>
      POST(
        new Request(`http://localhost/api/plans/${orphan.id}/attach-conversation`, {
          method: "POST",
          headers: { "x-user-id": U, "x-auth-token": session },
        }),
        { params: Promise.resolve({ id: orphan.id }) },
      );
    const first = (await (await attach()).json()) as { conversationId: string; created: boolean };
    assert.ok(first.conversationId);
    assert.equal(first.created, true);

    const second = (await (await attach()).json()) as { conversationId: string; created: boolean };
    assert.equal(second.conversationId, first.conversationId, "second attach must reuse the thread");
    assert.equal(second.created, false);
  });

  it("bills one paired FASTQ sample as one sample, not the SKU default", async () => {
    const prisma = new PrismaClient();
    const project = await prisma.project.findFirst({ where: { userId: U } });
    assert.ok(project);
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
    await prisma.$disconnect();

    const res = await draftPlan({ pipelineId: "bulk-rnaseq-fastq-v1" });
    assert.equal(res.status, 200);
    const { plan } = (await res.json()) as { plan: { sampleCount: number } };
    assert.equal(plan.sampleCount, 1, "_1/_2 is one sample");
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
