/**
 * Empty-signature fallback + Feishu notification, end to end.
 *
 * Production evidence behind these tests: every mock-adapter plot-agent failure
 * wrote `error: ""`, which produced `signature: ""` — and empty signatures were
 * silently dropped by BOTH the L3 tune memory and the L4 review gate. Ten of
 * the eleven real lessons on disk were invisible to the whole loop, and the
 * ops queue stayed empty, so nobody was ever notified. These tests pin the
 * closed loop for the exact failure shape that leaked.
 */

// Must stay first: `src/lib/db` reads DATABASE_URL once at module evaluation, so
// a URL assigned below the imports leaves the app on `.env`'s dev.db while the
// fixture writes its own file — `hits` then counts rows from earlier runs.
import { ownedDbDir, ownedDbUrl } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import { existsSync, mkdtempSync, readFileSync } from "fs";
import { rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";

// This file asserts the notification fires, but stubs fetch, so it opts out of
// the test-mode send guard. Without the opt-in the notification assertions
// below would pass vacuously.
process.env.BIOMNI_NOTIFY_ALLOW_IN_TESTS = "1";

const dbUrl = ownedDbUrl;
process.env.DATABASE_URL = dbUrl;
process.env.BIOMNI_CHAT_LLM = "0";
process.env.BIOMNI_SELF_IMPROVE = "1";
const lessonsRoot = mkdtempSync(join(tmpdir(), "bg-lessons-fallback-"));
process.env.BIOMNI_LESSONS_ROOT = lessonsRoot;

// Same failure, different job ids / retry counters / hashes — the exact noise
// the signature normalizer exists to collapse. No `error` field anywhere, which
// is the leak that motivated the fallback.
const LOG_A =
  "[mock] submit plot-agent-v1\n交付验收失败：缺少必需产物 volcano_plot.png (job m-4821, retry 1, sha aabbccddeeff00112233445566778899)\n";
const LOG_B =
  "[mock] submit plot-agent-v1\n交付验收失败：缺少必需产物 volcano_plot.png (job m-99913, retry 3, sha 112233445566778899aabbccddeeff00)\n";

const recorded: Array<{ url: string; body: Record<string, unknown> }> = [];
const realFetch = globalThis.fetch;

function stubFetch() {
  recorded.length = 0;
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    recorded.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    return new Response(JSON.stringify({ code: 0 }), { status: 200 });
  }) as typeof fetch;
}

async function seedFailedJob(jobId: string, logTail: string) {
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient();
  const uid = `u-${jobId}`;
  await prisma.user.create({
    data: {
      id: uid,
      nickname: "t",
      orgName: "x",
      phone: "13900000091",
      wallet: { create: { availableFen: 100, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: uid, name: "t" } });
  await prisma.job.create({
    data: {
      id: jobId,
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      adapter: "mock",
      status: "failed",
      error: "",
      logTail,
      cpus: 4,
      memMb: 8192,
      timeSec: 1800,
    },
  });
  await prisma.$disconnect();
}

before(async () => {
  // The fetch double below always answers success, but stub the lark-cli
  // fallback as well: if the webhook ever fails, the notifier falls through to
  // the CLI and would otherwise spawn the real one and send a live message.
  const { setCliRunnerForTests } = await import("../src/lib/ops/notify-feishu");
  setCliRunnerForTests(async () => ({ stdout: JSON.stringify({ ok: false, error: { type: "test-double" } }) }));
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  globalThis.fetch = realFetch;
  const { setCliRunnerForTests } = await import("../src/lib/ops/notify-feishu");
  setCliRunnerForTests(null);
  delete process.env.BIOMNI_FEISHU_WEBHOOK_URL;
  await rm(ownedDbDir, { recursive: true, force: true }).catch(() => undefined);
});

describe("failure signature fallback (L1/L3)", () => {
  it("keeps the error-derived signature when the error text exists", async () => {
    const { failureSignature, failureSignatureWithFallback } = await import("../src/lib/ops/param-tune");
    const error = "批次校验失败：每个分组至少 2 个样本";
    assert.equal(failureSignatureWithFallback(error, LOG_A), failureSignature(error));
  });

  it("derives a stable signature from log-tail key lines when error is empty", async () => {
    const { failureSignatureWithFallback } = await import("../src/lib/ops/param-tune");
    const a = failureSignatureWithFallback("", LOG_A);
    const b = failureSignatureWithFallback("", LOG_B);
    assert.ok(a.length > 0, "the fallback must produce a signature");
    assert.equal(a, b, "ids/retries/hashes must not split identical failures apart");
    assert.match(a, /缺少必需产物/);
  });

  it("falls back to trailing lines when nothing looks like an error", async () => {
    const { failureSignatureWithFallback } = await import("../src/lib/ops/param-tune");
    const sig = failureSignatureWithFallback("", "[mock] submit plot-agent-v1\nplot kind=volcano\n");
    assert.ok(sig.length > 0);
    assert.match(sig, /volcano|plot/);
  });

  it("returns empty only when both error and log tail are empty", async () => {
    const { failureSignatureWithFallback } = await import("../src/lib/ops/param-tune");
    assert.equal(failureSignatureWithFallback("", ""), "");
    assert.equal(failureSignatureWithFallback("", "   \n  \n"), "");
  });
});

describe("tune memory counts occurrences even without a patch", () => {
  it("records hits=1 with an empty patch and increments on recurrence", async () => {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    const { recordFailureTune, tunedParamsFor } = await import("../src/lib/ops/param-tune");
    const signature = "fallback-no-patch-sig";

    await recordFailureTune({ pipelineId: "plot-agent-v1", signature, patch: {}, jobId: "j1" });
    let tune = await prisma.paramTune.findUniqueOrThrow({
      where: { pipelineId_signature: { pipelineId: "plot-agent-v1", signature } },
    });
    assert.equal(tune.hits, 1, "occurrence counting must not need a patch");
    assert.equal(tune.patchJson, "{}");

    await recordFailureTune({ pipelineId: "plot-agent-v1", signature, patch: {}, jobId: "j2" });
    tune = await prisma.paramTune.findUniqueOrThrow({
      where: { pipelineId_signature: { pipelineId: "plot-agent-v1", signature } },
    });
    assert.equal(tune.hits, 2);

    assert.equal(await tunedParamsFor("plot-agent-v1", signature), null, "empty patches never merge into proposals");
    await prisma.$disconnect();
  });
});

describe("empty-error jobs stay inside the loop", () => {
  it("ingest lands in lesson + tune + review queue + RAG index and notifies", async () => {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    const { ingestFailedJob } = await import("../src/lib/ops/postmortem");
    const { LESSONS_ROOT, lessonFileForJob, parseLessonMeta } = await import("../src/lib/ops/lessons");
    const { failureSignatureWithFallback } = await import("../src/lib/ops/param-tune");

    await seedFailedJob("job_fb_a", LOG_A);

    process.env.BIOMNI_FEISHU_WEBHOOK_URL = "https://open.feishu.cn/open-apis/bot/v2/hook/unit";
    stubFetch();
    const first = await ingestFailedJob("job_fb_a");
    assert.ok(first?.created, "empty-error ingest must sediment a lesson");

    // L1: the lesson file carries the log-tail-derived signature.
    const file = lessonFileForJob(LESSONS_ROOT, "job_fb_a");
    assert.ok(existsSync(file));
    const meta = parseLessonMeta(readFileSync(file, "utf8"));
    assert.ok(meta, "lesson meta must parse");
    assert.equal(meta!.signature, failureSignatureWithFallback("", LOG_A));
    assert.ok(meta!.signature.length > 0, "the signature must no longer be empty");

    // L3: the occurrence row exists even though this failure has no param patch.
    const tune = await prisma.paramTune.findUniqueOrThrow({
      where: {
        pipelineId_signature: {
          pipelineId: "plot-agent-v1",
          signature: failureSignatureWithFallback("", LOG_A),
        },
      },
    });
    assert.equal(tune.hits, 1);
    assert.equal(tune.lastJobId, "job_fb_a");

    // L4: first occurrence of the (previously invisible) signature reaches the queue.
    const reviews = await prisma.opsChangeRequest.findMany({ where: { action: "lesson.review" } });
    assert.equal(reviews.length, 1, "one review per new signature");
    assert.equal(reviews[0].status, "pending");
    assert.equal(reviews[0].proposedById, "ai-self-improve");

    // The lesson entered the retrieval index on the write path.
    const indexed = await prisma.knowledgeSource.findUnique({
      where: { kind_refId: { kind: "postmortem", refId: "job_fb_a" } },
    });
    assert.ok(indexed, "ingest must push the lesson into the RAG index");
    const chunks = await prisma.knowledgeChunk.count({ where: { sourceId: indexed!.id } });
    assert.ok(chunks > 0);

    // The queue entry reached the Feishu webhook.
    for (let i = 0; i < 100 && recorded.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(recorded.length, 1, "one notification for the new signature");
    const text = String((recorded[0].body as { content?: { text?: string } }).content?.text || "");
    assert.match(text, /lesson\.review/);
    assert.match(text, /job_fb_a|plot-agent-v1/);
    // The review queue moved to the admin console; the notification must link
    // there and nowhere else (a stale /ops/reviews link is a dead end).
    assert.match(text, /\/admin\/reviews/);
    assert.doesNotMatch(text, /\/ops\/reviews/);
    await prisma.$disconnect();
  });

  it("recurrence reinforces the tune without a second review or notification", async () => {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    const { ingestFailedJob } = await import("../src/lib/ops/postmortem");
    const { failureSignatureWithFallback } = await import("../src/lib/ops/param-tune");

    await seedFailedJob("job_fb_b", LOG_B);
    stubFetch();
    const second = await ingestFailedJob("job_fb_b");
    assert.ok(second?.created, "a different job still gets its own lesson");

    const tune = await prisma.paramTune.findUniqueOrThrow({
      where: {
        pipelineId_signature: {
          pipelineId: "plot-agent-v1",
          signature: failureSignatureWithFallback("", LOG_A),
        },
      },
    });
    assert.equal(tune.hits, 2, "the recurring signature reinforces the memory");

    const reviews = await prisma.opsChangeRequest.count({ where: { action: "lesson.review" } });
    assert.equal(reviews, 1, "recurrences must not spam the review queue");

    await new Promise((r) => setTimeout(r, 100));
    assert.equal(recorded.length, 0, "recurrences must not spam the webhook");
    await prisma.$disconnect();
  });

  it("diagnosis cites the lessons and merges the log-tail-keyed tune patch", async () => {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    const { recordFailureTune } = await import("../src/lib/ops/param-tune");
    const { failureSignatureWithFallback } = await import("../src/lib/ops/param-tune");
    const { diagnoseFailurePreferred } = await import("../src/lib/agent/revise");

    // A remembered fix keyed by the fallback signature — exactly the key an
    // empty-error recurrence would look up.
    const signature = failureSignatureWithFallback("", LOG_B);
    await recordFailureTune({
      pipelineId: "plot-agent-v1",
      signature,
      patch: { plotKind: "volcano", emitManifest: true },
      jobId: "job_fb_seed",
    });

    const proposal = await diagnoseFailurePreferred({
      id: "job_fb_c",
      pipelineId: "plot-agent-v1",
      error: "",
      logTail: LOG_B,
      params: {},
      sampleCount: 1,
    });

    assert.equal(proposal.params.plotKind, "volcano", "the remembered patch must merge via the fallback signature");
    assert.equal(proposal.params.emitManifest, true);
    assert.match(proposal.reason, /历史失败复盘/, "the debug role must cite the retrieved lessons");
    assert.match(proposal.reason, /job_fb_a|job_fb_b/);
    await prisma.$disconnect();
  });
});
