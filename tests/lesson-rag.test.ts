/**
 * L2 closure: sedimented lessons inside the chat RAG corpus.
 *
 * The gap this file pins: the corpus used to index only SOPs and the pipeline
 * catalog, so failure lessons were retrievable nowhere except the postmortem
 * writer's own "similar cases" scan. Lessons must now surface through BOTH
 * retrieval passes — vector (`postmortem` kind) and lexical (no index needed
 * at all) — so the plan/debug roles see prior failures the moment they exist.
 */

// Must stay first: `src/lib/db` reads DATABASE_URL once at module evaluation, and
// a repo-relative `prisma/lesson-rag.db` cannot be reset reliably — the delete in
// `before()` races the previous run's engine, fails silently, and the stale rows
// then decide what the corpus looks like.
import { ownedDbDir, ownedDbUrl } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import { mkdtempSync } from "fs";
import { rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";

const dbUrl = ownedDbUrl;
process.env.DATABASE_URL = dbUrl;
process.env.BIOMNI_CHAT_LLM = "0";
const lessonsRoot = mkdtempSync(join(tmpdir(), "bg-lessons-rag-"));
process.env.BIOMNI_LESSONS_ROOT = lessonsRoot;

before(async () => {
  const { writeLesson } = await import("../src/lib/ops/lessons");
  writeLesson(lessonsRoot, {
    jobId: "job_rag_bulk",
    pipelineId: "bulk-rnaseq-fastq-v1",
    signature: "groups too small",
    title: "bulk-rnaseq-fastq-v1 失败复盘：每个分组至少 2 个样本",
    markdown: [
      "## 现象",
      "",
      "- 失败信息：批次校验失败：每个分组至少 2 个样本",
      "",
      "## 建议参数修正",
      "",
      "把 treat/ctrl 分组各补齐至少 2 个重复后再提交。",
    ].join("\n"),
    source: "rule",
  });
  writeLesson(lessonsRoot, {
    jobId: "job_rag_plot",
    pipelineId: "plot-agent-v1",
    signature: "delivery missing volcano",
    title: "plot-agent-v1 失败复盘：缺少必需产物 volcano_plot.png",
    markdown: [
      "## 现象",
      "",
      "- 失败信息：交付验收失败：缺少必需产物 volcano_plot.png",
      "",
      "## 建议参数修正",
      "",
      "绘图输入显式锁定 table.tsv，并声明 emitManifest。",
    ].join("\n"),
    source: "rule",
  });

  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  await rm(ownedDbDir, { recursive: true, force: true }).catch(() => undefined);
});

describe("lesson corpus indexing", () => {
  it("upserts every lesson as a postmortem source", async () => {
    const { createMemoryStore } = await import("../src/lib/rag/store");
    const { indexLessonCorpus } = await import("../src/lib/rag/corpus");
    const store = createMemoryStore();

    const report = await indexLessonCorpus(store);
    assert.equal(report.kind, "postmortem");
    assert.equal(report.sources, 2);
    assert.ok(report.chunks > 0, "lesson bodies must produce chunks");
    assert.deepEqual(report.failures, []);

    const stats = await store.stats();
    assert.equal(stats.sources, 2);
  });

  it("is idempotent per lesson jobId", async () => {
    const { createMemoryStore } = await import("../src/lib/rag/store");
    const { upsertLessonSource } = await import("../src/lib/rag/corpus");
    const { readLessons } = await import("../src/lib/ops/lessons");
    const store = createMemoryStore();

    const lesson = readLessons(lessonsRoot)[0];
    await upsertLessonSource(store, lesson);
    await upsertLessonSource(store, lesson);
    const stats = await store.stats();
    assert.equal(stats.sources, 1, "re-upsert replaces, never duplicates");
  });

  it("indexCorpus now includes the lesson pass and stays idempotent", async () => {
    const { createMemoryStore } = await import("../src/lib/rag/store");
    const { indexCorpus } = await import("../src/lib/rag/corpus");
    const store = createMemoryStore();

    const reports = await indexCorpus(store);
    assert.equal(reports.length, 3);
    assert.equal(reports[2].kind, "postmortem");
    assert.equal(reports[2].sources, 2);

    const before = await store.stats();
    await indexCorpus(store);
    const after = await store.stats();
    assert.equal(after.chunks, before.chunks, "re-indexing must not duplicate chunks");
  });
});

describe("lesson retrieval, both passes", () => {
  it("reaches the vector pass as kind postmortem", async () => {
    const { createMemoryStore } = await import("../src/lib/rag/store");
    const { indexLessonCorpus } = await import("../src/lib/rag/corpus");
    const { retrieveContext } = await import("../src/lib/rag/retrieve");
    const store = createMemoryStore();
    await indexLessonCorpus(store);

    const passages = await retrieveContext("每个分组至少 2 个样本 失败", {
      store,
      limit: 4,
      kinds: ["postmortem"],
    });
    assert.ok(passages.length >= 1, "a matching lesson must be retrievable");
    assert.equal(passages[0].kind, "postmortem");
    assert.equal(passages[0].refId, "job_rag_bulk");
  });

  it("rides the lexical pass with no vector index at all", async () => {
    const { retrieveContext, lexicalRetrieve } = await import("../src/lib/rag/retrieve");

    const filtered = lexicalRetrieve("每个分组至少 2 个样本", 10, ["postmortem"]);
    assert.ok(filtered.length >= 1, "lessons must appear in the lexical pass");
    assert.equal(filtered[0].kind, "postmortem");
    assert.equal(filtered[0].refId, "job_rag_bulk");

    const passages = await retrieveContext("缺少必需产物 volcano_plot.png", { lexicalOnly: true, limit: 4 });
    assert.ok(
      passages.some((p) => p.kind === "postmortem" && p.refId === "job_rag_plot"),
      "lexical-only retrieval must still surface lessons",
    );
  });

  it("kind filtering still excludes lessons when callers scope to other kinds", async () => {
    const { lexicalRetrieve } = await import("../src/lib/rag/retrieve");
    const catalogOnly = lexicalRetrieve("volcano volcano_plot", 5, ["catalog"]);
    for (const p of catalogOnly) assert.notEqual(p.kind, "postmortem");
  });
});
