/**
 * Build / refresh the retrieval index.
 *
 *   tsx scripts/knowledge-index.ts                # SOP + catalog + 失败复盘 lessons
 *   tsx scripts/knowledge-index.ts --pubmed       # also pull literature
 *   tsx scripts/knowledge-index.ts --reset        # drop everything first
 *   tsx scripts/knowledge-index.ts --stats        # report only
 *
 * The topic list below is the standing watchlist for automatic literature
 * ingestion. Keep it aligned with what the platform actually sells; indexing
 * subjects nobody can run just pollutes retrieval with unactionable hits.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { countLiterature } from "../src/lib/rag/literature-store";
import { ingestPubMedQueries } from "@/lib/rag/ingest-pubmed";
import { createVectorStore } from "@/lib/rag/store";
import { indexCorpus } from "@/lib/rag/corpus";

const PUBMED_TOPICS = [
  "bulk RNA-seq differential expression best practice 2025",
  "single cell RNA-seq doublet removal benchmark",
  "ATAC-seq peak calling parameter guidelines",
  "spatial transcriptomics deconvolution methods",
  "ChIP-seq peak caller comparison macs2",
];

/** Minimal .env reader so the script works outside `next`. */
function loadDotEnv() {
  const path = resolve(process.cwd(), ".env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0 || trimmed.startsWith("#")) continue;
    const key = trimmed.slice(0, eq).trim();
    if (process.env[key] !== undefined) continue;
    process.env[key] = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
  }
}

async function main() {
  loadDotEnv();
  const args = new Set(process.argv.slice(2));
  const store = createVectorStore();

  if (args.has("--stats")) {
    const stats = await store.stats();
    console.log("[stats]", JSON.stringify({ ...stats, literature: await countLiterature() }, null, 2));
    return;
  }

  if (args.has("--reset")) {
    await store.clear();
    console.log("[reset] index cleared");
  }

  console.log(`[index] backend=${store.backend}`);
  const reports = await indexCorpus(store);
  for (const report of reports) {
    const status = report.failures.length ? `failures=${report.failures.length}` : "ok";
    console.log(
      `[index] ${report.kind}: sources=${report.sources} chunks=${report.chunks} dims=${report.dims} provider=${report.provider} ${status}`,
    );
    for (const failure of report.failures) console.log(`   ! ${failure}`);
  }

  if (args.has("--pubmed")) {
    console.log(`[pubmed] topics=${PUBMED_TOPICS.length}`);
    const results = await ingestPubMedQueries(PUBMED_TOPICS, store);
    for (const r of results) {
      console.log(
        `[pubmed] "${r.query.slice(0, 48)}": found=${r.found} fetched=${r.fetched} indexed=${r.indexed} skipped=${r.skipped}${r.reason ? ` reason=${r.reason}` : ""}`,
      );
    }
  }

  const stats = await store.stats();
  console.log(`[done] chunks=${stats.chunks} sources=${stats.sources} dims=${stats.dims}`);
}

main().catch((error) => {
  console.error("[fatal]", error instanceof Error ? error.message : error);
  process.exit(1);
});
