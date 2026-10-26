/** Offline acceptance: no Prisma, external embeddings, shared lessons or index rebuild. */
import { after, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fixture from "./fixtures/rag-retrieval-acceptance.json";
import type { RetrievedPassage } from "../src/lib/rag/retrieve";
import type { StoredChunk, VectorMatch } from "../src/lib/rag/store";

// Set before require: lessons captures its root at module initialization.
const lessonsRoot = mkdtempSync(join(tmpdir(), "rag-retrieval-acceptance-"));
const envKeys = ["BIOGENIUS_EMBEDDING_PROVIDER", "BIOGENIUS_LESSONS_ROOT", "BIOGENIUS_RAG"] as const;
const previous = new Map(envKeys.map((key) => [key, process.env[key]]));
// A future provider-resolution regression must fail locally instead of making
// an external request; the hook also catches requests swallowed by fallback.
const networkGuard = mock.method(globalThis, "fetch", async () => {
  throw new Error("External requests are forbidden in retrieval acceptance");
});
process.env.BIOGENIUS_EMBEDDING_PROVIDER = "hashed";
process.env.BIOGENIUS_LESSONS_ROOT = lessonsRoot;
delete process.env.BIOGENIUS_RAG;
const { hashEmbedding, embedTexts } = require("../src/lib/rag/embedding") as typeof import("../src/lib/rag/embedding");
const { createMemoryStore } = require("../src/lib/rag/store") as typeof import("../src/lib/rag/store");
const { fuse, lexicalRetrieve, retrieveContext, toKnowHowHits, formatContextBlock } = require("../src/lib/rag/retrieve") as typeof import("../src/lib/rag/retrieve");
after(() => {
  try {
    assert.equal(networkGuard.mock.callCount(), 0, "acceptance must not attempt any network request");
  } finally {
    networkGuard.mock.restore();
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(lessonsRoot, { recursive: true, force: true });
  }
});

function passage(refId: string): RetrievedPassage {
  return { id: `literature:${refId}`, kind: "literature", refId, title: refId,
    snippet: `evidence ${refId}`, url: null, meta: {}, score: 1, lexicalScore: 10, vectorScore: 0 };
}
function matches(refs: string[]): VectorMatch[] {
  return refs.map((refId, index) => ({
    score: 1 - index / 10,
    chunk: { id: `${refId}:${index}`, sourceId: refId, kind: "literature", refId,
      title: refId, text: `chunk ${index} evidence`, ordinal: index,
      url: null, meta: {}, embedding: [1, 0] } satisfies StoredChunk,
  }));
}
async function memoryFixture() {
  // Exercise the real default memory ranking and real hash embedding, not a
  // non-zero query stub that would manufacture empty-query false positives.
  const store = createMemoryStore();
  for (const source of fixture.memorySources) {
    const indexed = await store.upsertSource({ ...source, kind: "literature",
      chunks: source.chunks.map((text) => ({ text })) });
    assert.equal(indexed.provider, "hashed");
  }
  return store;
}
const refs = (rows: RetrievedPassage[]) => rows.map((row) => row.refId);

describe("offline retrieval acceptance v1", () => {
  for (const entry of fixture.aliases) {
    it(`Chinese curated alias: ${entry.query} → ${entry.expectedRefId}`, () => {
      const hits = lexicalRetrieve(entry.query, 5, ["catalog"]);
      assert.equal(hits[0]?.refId, entry.expectedRefId);
      assert.ok(hits.every((hit) => hit.kind === "catalog" && hit.vectorScore === 0));
    });
  }

  it("empty and whitespace queries produce no hits with the default hash/ranking path", async () => {
    const store = await memoryFixture();
    assert.equal((await store.stats()).chunks, 3, "non-empty index is required for this check");
    for (const query of fixture.emptyQueries) {
      const embedded = await embedTexts([query]);
      assert.equal(embedded.provider, "hashed");
      assert.ok(embedded.vectors[0].every((value) => value === 0));
      assert.deepEqual(await store.search(embedded.vectors[0]), []);
      // Only the store is overridden. SOP/catalog are read locally; the empty
      // private lessons directory makes the default all-kinds pass isolated.
      assert.deepEqual(await retrieveContext(query, { store }), []);
    }
  });

  it("multiple matching chunks yield one attributed output citation", async () => {
    const store = await memoryFixture();
    const vector = await store.search(hashEmbedding(fixture.memoryQuery), { kinds: ["literature"] });
    assert.equal(vector.filter((match) => match.chunk.refId === "acceptance-multi").length, 2);
    const output = await retrieveContext(fixture.memoryQuery, { store, kinds: ["literature"], limit: 10 });
    assert.equal(output.filter((hit) => hit.refId === "acceptance-multi").length, 1);
    assert.equal(new Set(output.map((hit) => `${hit.kind}:${hit.refId}`)).size, output.length);
    assert.equal(toKnowHowHits(output).filter((hit) => hit.id === "acceptance-multi").length, 1);
    assert.equal(formatContextBlock(output).split("《验收空间邻域》").length - 1, 1);
  });

  for (const degraded of [false, true]) {
    it(`intersection outranks each independent first-ranked source (degraded=${degraded})`, () => {
      const input = fixture.intersection;
      const output = fuse("evidence", input.lexicalRefs.map(passage), matches(input.vectorRefs), degraded, 10);
      assert.equal(output[0].refId, input.expectedFirst);
      assert.ok(output[0].vectorScore > 0 && output[0].lexicalScore > 0);
      assert.equal(output.length, 3);
    });
  }

  it("fixed inputs repeat deterministically, including equal-score ties", async () => {
    const store = await memoryFixture();
    const baseline = await retrieveContext(fixture.memoryQuery, { store, kinds: ["literature"], limit: 10 });
    const tied = [passage("tie-a"), passage("tie-b")];
    // Opposite ranks produce exactly equal RRF scores. No contract is assumed
    // about permutation invariance: stability means the same ordered input.
    const tiedVector = matches(["tie-b", "tie-a"]);
    const tieBaseline = fuse("evidence", tied, tiedVector, false, 10);
    assert.equal(tieBaseline[0].score, tieBaseline[1].score);
    for (let run = 0; run < 10; run++) {
      assert.deepEqual(await retrieveContext(fixture.memoryQuery, { store, kinds: ["literature"], limit: 10 }), baseline);
      assert.deepEqual(fuse("evidence", tied, tiedVector, false, 10), tieBaseline);
    }
    assert.equal(baseline[0]?.refId, "acceptance-multi");
  });

  it("compares cumulative evidence vs best-chunk policies without selecting a product contract", (t) => {
    const input = fixture.policyComparison;
    const vector = matches(input.vectorRefs);
    const rankPolicy = (accumulate: boolean) => {
      const votes = new Map<string, number>();
      vector.forEach((match, index) => {
        const ref = match.chunk.refId;
        const vote = 1 / (60 + index + 1);
        votes.set(ref, accumulate ? (votes.get(ref) ?? 0) + vote : Math.max(votes.get(ref) ?? 0, vote));
      });
      return [...votes].sort((a, b) => b[1] - a[1]).map(([ref]) => ref);
    };
    const cumulative = rankPolicy(true);
    const bestChunk = rankPolicy(false);
    assert.deepEqual(cumulative, input.cumulativeOrder);
    assert.deepEqual(bestChunk, input.bestChunkOrder);
    assert.notDeepEqual(cumulative, bestChunk, "fixture must distinguish the policies");
    const actual = refs(fuse("evidence", [], vector, false, 10));
    assert.equal(new Set(actual).size, 2, "both policies must cite each source once");
    // Deliberately no assertion of actual ordering: this is an observation,
    // not approval of either ranking policy. The diagnostic records drift.
    t.diagnostic(JSON.stringify({ policyObservation: { actual, cumulative, bestChunk,
      matches: JSON.stringify(actual) === JSON.stringify(cumulative) ? "cumulative" :
        JSON.stringify(actual) === JSON.stringify(bestChunk) ? "best-chunk" : "other-review-required" } }));
  });
});
