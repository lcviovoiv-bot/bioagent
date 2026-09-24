/**
 * Module 5 public surface — Memory & RAG.
 *
 * Everything below degrades independently. No embedding key, no vector service,
 * or no network still leaves working (if weaker) retrieval, because each layer
 * falls back rather than throwing. That is deliberate: a knowledge system that
 * fails closed would take the whole agent down over a missing API key.
 */

export {
  cosineSimilarity,
  embedText,
  embedTexts,
  hashEmbedding,
  l2Normalize,
  resolveEmbeddingProvider,
  type EmbeddingProviderName,
  type EmbeddingResult,
} from "@/lib/rag/embedding";

export {
  createMemoryStore,
  createQdrantStore,
  createSqliteStore,
  createVectorStore,
  parseEmbedding,
  rankByCosine,
  KNOWLEDGE_KINDS,
  type KnowledgeKind,
  type SearchFilter,
  type StoreStats,
  type StoredChunk,
  type UpsertSourceInput,
  type VectorMatch,
  type VectorStore,
} from "@/lib/rag/store";

export {
  formatContextBlock,
  fuse,
  lexicalRetrieve,
  retrieveContext,
  toKnowHowHits,
  type RetrievedPassage,
  type RetrievalOptions,
} from "@/lib/rag/retrieve";

export {
  chunkDocument,
  chunkEmbedText,
  estimateTokens,
  type Chunk,
  type ChunkOptions,
} from "@/lib/rag/chunk";

export {
  indexCorpus,
  indexPipelineCatalog,
  indexSopCorpus,
  type IndexReport,
} from "@/lib/rag/corpus";

export {
  ingestPubMed,
  ingestPubMedQueries,
  type IngestOptions,
  type IngestResult,
} from "@/lib/rag/ingest-pubmed";

export { countLiterature, listLiterature, type LiteratureRecord } from "@/lib/rag/literature-store";

export {
  formatEpisodeBlock,
  recallEpisodes,
  recordEpisode,
  type EpisodeInput,
  type EpisodeRecall,
} from "@/lib/rag/episodic";

export { querySignature, signatureOverlap } from "@/lib/rag/signature";
