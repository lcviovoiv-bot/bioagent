/**
 * Module 5 · Memory & RAG.
 *
 * These tests focus on the failure modes that are easy to get silently wrong:
 * dimension mismatches that score garbage instead of nothing, re-indexing that
 * leaves duplicate chunks competing, and missing credentials that should degrade
 * rather than throw.
 */

// Must stay first: `src/lib/db` reads DATABASE_URL once at module evaluation.
// The suite used to `rmSync` a repo-relative `prisma/rag-memory.db` at load time,
// which (a) left the previous run's rows behind whenever the delete lost a race
// and (b) tripped the platform's bulk-delete guard once a full sweep had already
// racked up deletions in the same turn. A per-process temp file needs neither.
import { ownedDbUrl } from "./support/owned-db-env";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";

const dbUrl = ownedDbUrl;
process.env.DATABASE_URL = dbUrl;

execSync("npx prisma db push --skip-generate --accept-data-loss", {
  env: { ...process.env, DATABASE_URL: dbUrl },
  stdio: "inherit",
});

// Modules that import `@/lib/db` instantiate the Prisma singleton at import
// time, so they load lazily below — after DATABASE_URL is set. Everything else
// keeps prisma behind a function-level dynamic import and is safe to hoist.
const { hashEmbedding, cosineSimilarity, resolveEmbeddingProvider, embedTexts } = require("../src/lib/rag/embedding") as typeof import("../src/lib/rag/embedding");
const { chunkDocument, estimateTokens } = require("../src/lib/rag/chunk") as typeof import("../src/lib/rag/chunk");
const { createMemoryStore, createSqliteStore, rankByCosine } = require("../src/lib/rag/store") as typeof import("../src/lib/rag/store");
const { fuse, lexicalRetrieve, retrieveContext, toKnowHowHits, formatContextBlock } = require("../src/lib/rag/retrieve") as typeof import("../src/lib/rag/retrieve");
const { querySignature, signatureOverlap } = require("../src/lib/rag/signature") as typeof import("../src/lib/rag/signature");
const { indexCorpus, indexSopCorpus } = require("../src/lib/rag/corpus") as typeof import("../src/lib/rag/corpus");

async function dbModules() {
  return {
    episodic: await import("../src/lib/rag/episodic"),
    ingest: await import("../src/lib/rag/ingest-pubmed"),
    literature: await import("../src/lib/rag/literature-store"),
  };
}

describe("embedding provider", () => {
  it("falls back to the hash backend when no credentials exist", () => {
    const provider = resolveEmbeddingProvider({ provider: "hashed" });
    assert.equal(provider.name, "hashed");
    assert.equal(provider.dims, 256);
  });

  it("resolves openai when a key is present, and nothing without one", () => {
    const before = process.env.EMBEDDING_API_KEY;
    try {
      process.env.EMBEDDING_API_KEY = "sk-test";
      assert.equal(resolveEmbeddingProvider().name, "openai");
      delete process.env.EMBEDDING_API_KEY;
      delete process.env.OPENAI_API_KEY;
      assert.equal(resolveEmbeddingProvider().name, "hashed");
    } finally {
      if (before === undefined) delete process.env.EMBEDDING_API_KEY;
      else process.env.EMBEDDING_API_KEY = before;
    }
  });

  it("produces deterministic, unit-norm vectors", () => {
    const a = hashEmbedding("bulk RNA-seq differential expression");
    const b = hashEmbedding("bulk RNA-seq differential expression");
    assert.deepEqual(a, b);
    assert.equal(a.length, 256);
    const norm = Math.sqrt(a.reduce((s, v) => s + v * v, 0));
    assert.ok(Math.abs(norm - 1) < 1e-6, `expected unit norm, got ${norm}`);
  });

  it("scores related text above unrelated text even under hashing", () => {
    const target = hashEmbedding("差异表达分析 DESeq2 counts 矩阵");
    const related = hashEmbedding("差异表达分析 DESeq2 counts");
    const unrelated = hashEmbedding("蛋白晶体结构冷冻电镜分辨率");
    const rel = cosineSimilarity(target, related);
    const unrel = cosineSimilarity(target, unrelated);
    assert.ok(rel > unrel, `related ${rel} should beat unrelated ${unrel}`);
  });

  it("returns zero rather than nonsense for mismatched widths", () => {
    assert.equal(cosineSimilarity([1, 0], [1, 0, 0]), 0);
  });

  it("degrades to hashing instead of throwing when the backend is unreachable", async () => {
    // Point auto-resolution at a dead TEI endpoint so the network path is really
    // exercised, rather than short-circuiting on a missing provider config.
    const beforeTei = process.env.EMBEDDING_TEI_URL;
    const beforeKey = process.env.EMBEDDING_API_KEY;
    const beforeOpenAi = process.env.OPENAI_API_KEY;
    delete process.env.EMBEDDING_API_KEY;
    delete process.env.OPENAI_API_KEY;
    process.env.EMBEDDING_TEI_URL = "http://127.0.0.1:1";
    try {
      assert.equal(resolveEmbeddingProvider().name, "tei");
      const result = await embedTexts(["hello"]);
      assert.equal(result.provider, "hashed");
      assert.equal(result.degraded, true);
      assert.equal(result.vectors.length, 1);
      assert.equal(result.vectors[0].length, 256);
    } finally {
      restore("EMBEDDING_TEI_URL", beforeTei);
      restore("EMBEDDING_API_KEY", beforeKey);
      restore("OPENAI_API_KEY", beforeOpenAi);
    }
  });
});

/** Restore-or-delete helper so one test cannot leak credentials into the next. */
function restore(key: string, value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

describe("chunking", () => {
  it("splits on paragraph boundaries and preserves ordinal order", () => {
    const body = "第一段内容。\n\n第二段内容。\n\n第三段内容。";
    const chunks = chunkDocument(body);
    assert.ok(chunks.length >= 1);
    assert.deepEqual(chunks.map((c) => c.ordinal), chunks.map((_, i) => i));
  });

  it("hard-splits one oversized block instead of emitting a wall of text", () => {
    const sentence = "这是一个用于压力测试的长句，包含足够多的字符以超过预算。";
    const chunks = chunkDocument(sentence.repeat(60), { targetTokens: 100, overlapTokens: 10 });
    assert.ok(chunks.length > 1, "expected multiple chunks");
    for (const chunk of chunks) {
      assert.ok(estimateTokens(chunk.text) <= 140, `chunk too large: ${chunk.tokens}`);
    }
  });

  it("returns nothing for empty input", () => {
    assert.deepEqual(chunkDocument("   "), []);
  });

  it("counts CJK as denser than latin", () => {
    assert.ok(estimateTokens("差异表达分析") > 1);
  });
});

describe("rank fused retrieval", () => {
  const baseChunk = (id: string, embedding: number[]) => ({
    id,
    sourceId: "s1",
    kind: "sop" as const,
    refId: id,
    title: id,
    url: null,
    meta: {},
    ordinal: 0,
    text: "text",
    embedding,
  });

  it("promotes chunks found by both lexical and vector passes", () => {
    const both = { chunk: baseChunk("both", [1, 0]), score: 0.9 };
    const onlyVector = { chunk: baseChunk("vec", [0.9, 0.1]), score: 0.95 };
    const lexicalHit = {
      id: "both",
      title: "both",
      snippet: "",
      kind: "sop" as const,
      refId: "both",
      url: null,
      score: 1,
      vectorScore: 0,
      lexicalScore: 10,
      meta: {},
    };

    const fused = fuse("anything", [lexicalHit], [onlyVector, both], false, 10);
    assert.equal(fused[0].refId, "both", "agreement between passes should rank first");
    assert.ok(fused[0].lexicalScore > 0 && fused[0].vectorScore > 0);
    assert.equal(fused.length, 2, "one source cited once even when hit twice");
  });

  it("skips rows whose stored width disagrees with the query", () => {
    const matches = rankByCosine([baseChunk("wide", [1, 0, 0, 0])], [1, 0], 5);
    assert.equal(matches.length, 0, "mismatched vectors must not be scored");
  });

  it("reports mismatches through the callback", () => {
    let seen = 0;
    rankByCosine([baseChunk("a", [1, 0, 0]), baseChunk("b", [1, 0])], [1, 0], 5, () => {
      seen += 1;
    });
    assert.equal(seen, 1);
  });

  it("down-weights the vector pass when embeddings degraded", () => {
    const lexicalHit = {
      id: "lex",
      title: "lex",
      snippet: "",
      kind: "sop" as const,
      refId: "lex",
      url: null,
      score: 1,
      vectorScore: 0,
      lexicalScore: 10,
      meta: {},
    };
    const vectorHit = { chunk: baseChunk("vec", [1, 0]), score: 1 };

    const normal = fuse("q", [lexicalHit], [vectorHit], false, 10);
    const degraded = fuse("q", [lexicalHit], [vectorHit], true, 10);
    assert.equal(degraded[0].refId, "lex", "degraded embeddings should not outrank real lexical matches");
    assert.ok(
      degraded[0].score - degraded[1].score > normal[0].score - normal[1].score,
      "degraded mode should widen the gap in favour of the lexical result",
    );
  });
});

describe("query signatures", () => {
  it("collapses sample counts and identifiers so the same intent collides", () => {
    const a = querySignature("我有 6 个小鼠样本，想做差异表达分析");
    const b = querySignature("小鼠 ctrl treat 差异分析 12 例");
    assert.ok(a.length > 0 && b.length > 0);
    assert.ok(signatureOverlap(a, b) > 0, `expected overlap between "${a}" and "${b}"`);
  });

  it("drops stopwords entirely", () => {
    assert.equal(querySignature("请帮我分析一下").includes("请"), false);
  });

  it("is stable across whitespace and casing", () => {
    assert.equal(querySignature("  Bulk   RNA-Seq  "), querySignature("bulk rna-seq"));
  });

  it("returns zero overlap for disjoint queries", () => {
    assert.equal(signatureOverlap(querySignature("转录组差异"), querySignature("蛋白质结构预测")), 0);
  });
});

describe("memory vector store", () => {
  it("replaces chunks on re-index instead of accumulating duplicates", async () => {
    const store = createMemoryStore();
    const input = { kind: "sop" as const, refId: "doc", title: "Doc", chunks: [{ text: "a" }, { text: "b" }] };
    await store.upsertSource(input);
    await store.upsertSource({ ...input, chunks: [{ text: "c" }] });

    const stats = await store.stats();
    assert.equal(stats.chunks, 1, "stale chunks must be replaced");
    assert.equal(stats.sources, 1);
  });

  it("clear removes only the targeted kind", async () => {
    const store = createMemoryStore();
    await store.upsertSource({ kind: "sop", refId: "a", title: "A", chunks: [{ text: "x" }] });
    await store.upsertSource({ kind: "literature", refId: "PMID:1", title: "P", chunks: [{ text: "y" }] });
    await store.clear("literature");
    const stats = await store.stats();
    assert.equal(stats.sources, 1);
    assert.equal(stats.chunks, 1);
  });
});

describe("sqlite store + corpus index", () => {
  it("indexes the SOP corpus and retrieves it back", async () => {
    const store = createSqliteStore();
    const report = await indexSopCorpus(store);
    assert.ok(report.sources > 0, "expected SOP docs to be discovered");
    assert.ok(report.chunks > 0, "expected chunks to be written");
    assert.deepEqual(report.failures, []);

    const passages = await retrieveContext("人类遗传资源合规 限制", { store, limit: 3 });
    assert.ok(passages.length > 0, "expected a vector hit for a compliance question");
    assert.ok(passages[0].title.length > 0);
  });

  it("is idempotent across repeated indexing", async () => {
    const store = createSqliteStore();
    const first = await indexCorpus(store);
    const totalChunks = first.reduce((sum, r) => sum + r.chunks, 0);
    const before = await store.stats();
    assert.equal(before.chunks, totalChunks);

    await indexCorpus(store);
    const after = await store.stats();
    assert.equal(after.chunks, before.chunks, "re-indexing must not duplicate chunks");
  });

  it("indexes the pipeline catalog so SKU questions resolve", async () => {
    const store = createSqliteStore();
    const [, catalog] = await indexCorpus(store);
    assert.ok(catalog.chunks > 0, "expected catalog chunks");
    const passages = await retrieveContext("能跑单细胞转录组吗", { store, limit: 3, kinds: ["catalog"] });
    assert.ok(passages.length > 0, "expected a catalog hit");
  });
});

describe("hybrid retrieval behaviour", () => {
  it("answers lexically even with the vector layer disabled", async () => {
    const passages = await retrieveContext("QC 质量 标准", { lexicalOnly: true, limit: 3 });
    assert.ok(passages.length > 0, "lexical-only must still answer");
    for (const p of passages) assert.equal(p.vectorScore, 0);
  });

  it("never throws when the query is empty", async () => {
    const passages = await retrieveContext("", { limit: 2 });
    assert.ok(Array.isArray(passages));
  });

  it("lexicalRetrieve respects kind filtering", () => {
    const catalogOnly = lexicalRetrieve("单细胞", 5, ["catalog"]);
    assert.ok(catalogOnly.length > 0);
    for (const p of catalogOnly) assert.equal(p.kind, "catalog");
  });

  it("finds SKU entries lexically so degraded embeddings are not required", () => {
    // With no embedding key the vector vote is halved; SKU questions must still
    // resolve through curated aliases.
    const hits = lexicalRetrieve("单细胞转录组 10x", 5, ["catalog"]);
    assert.ok(hits.some((p) => p.refId.includes("scrna")), "expected the scRNA SKU to match lexically");
  });

  it("adapts passages to the citation card shape", () => {
    const hits = toKnowHowHits([
      {
        id: "sop:x",
        title: "T",
        snippet: "S",
        kind: "sop",
        refId: "x",
        url: null,
        score: 0.5,
        vectorScore: 0.2,
        lexicalScore: 0.3,
        meta: {},
      },
    ]);
    assert.equal(hits[0].title, "T");
    assert.equal(hits[0].snippet, "S");
  });

  it("formats a numbered, attributable context block", () => {
    const block = formatContextBlock([
      {
        id: "a",
        title: "Doc A",
        snippet: "snippet",
        kind: "sop",
        refId: "a",
        url: null,
        score: 1,
        vectorScore: 0,
        lexicalScore: 1,
        meta: {},
      },
    ]);
    assert.match(block, /\[1\]/);
    assert.match(block, /《Doc A》/);
  });
});

describe("pubmed ingestion gating", () => {
  it("reports 'disabled' instead of reaching the network", async () => {
    const before = process.env.BIOMNI_EXTERNAL_DBS;
    delete process.env.BIOMNI_EXTERNAL_DBS;
    try {
      const { ingest } = await dbModules();
      const store = createMemoryStore();
      const result = await ingest.ingestPubMed("rnaseq", store);
      assert.equal(result.reason, "disabled");
      assert.equal(result.indexed, 0);
      assert.ok(result.detail?.includes("BIOMNI_EXTERNAL_DBS"));
    } finally {
      if (before !== undefined) process.env.BIOMNI_EXTERNAL_DBS = before;
    }
  });

  it("starts with an empty bibliography", async () => {
    const { literature } = await dbModules();
    assert.equal(await literature.countLiterature(), 0);
  });
});

describe("episodic memory", () => {
  const load = async () => (await dbModules()).episodic;

  it("records a success and recalls it for a rephrased question", async () => {
    const { recordEpisode, recallEpisodes } = await load();
    await recordEpisode({
      query: "我有 6 个小鼠样本想做差异表达",
      summary: "bulk-rnaseq-v1，mouse/treat/ctrl",
      pipelineId: "bulk-rnaseq-v1",
      params: { species: "mouse", treatGroup: "treat" },
    });

    const recalled = await recallEpisodes("小鼠 ctrl treat 差异分析怎么做", { limit: 3 });
    assert.ok(recalled.length > 0, "expected the episode to be recalled");
    assert.equal(recalled[0].pipelineId, "bulk-rnaseq-v1");
    assert.equal(recalled[0].params.species, "mouse");
  });

  it("increments hits when the same intent recurs", async () => {
    const { recordEpisode, recallEpisodes } = await load();
    await recordEpisode({ query: "单细胞降维聚类怎么做", summary: "scrna", pipelineId: "scrna-seq-v1" });
    await recordEpisode({ query: "单细胞 降维 聚类 分析", summary: "scrna", pipelineId: "scrna-seq-v1" });
    const recalled = await recallEpisodes("单细胞降维聚类", { limit: 3 });
    const match = recalled.find((r) => r.pipelineId === "scrna-seq-v1");
    assert.ok(match && match.hits >= 2, "expected repeated successes to accumulate");
  });

  it("returns nothing for an unrelated question", async () => {
    const { recallEpisodes } = await load();
    const recalled = await recallEpisodes("冷冻电镜结构解析服务报价", { limit: 3 });
    assert.equal(recalled.length, 0);
  });

  it("formats episodes into a grounded prompt block", async () => {
    const { formatEpisodeBlock } = await load();
    const block = formatEpisodeBlock([
      { id: "1", signature: "s", summary: "summary", pipelineId: "p", params: {}, hits: 2, overlap: 0.5 },
    ]);
    assert.match(block, /\[1\]/);
    assert.match(block, /相似提问/);
  });
});
