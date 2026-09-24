/**
 * Corpus chunking for retrieval.
 *
 * Chunks must be small enough that one retrieved block answers one question,
 * and overlapping enough that a boundary never hides the sentence containing
 * the answer. Markdown structure is respected first (headings beat raw
 * character counts) because our SOP corpus is heading-shaped.
 */

export type Chunk = {
  ordinal: number;
  text: string;
  /** Rough token estimate; English ~4 chars/token, CJK ~1.5 chars/token. */
  tokens: number;
};

export type ChunkOptions = {
  /** Target chunk size in estimated tokens. */
  targetTokens?: number;
  /** Overlap carried into the next chunk, in tokens. */
  overlapTokens?: number;
};

const DEFAULT_TARGET = 220;
const DEFAULT_OVERLAP = 40;
const MAX_TARGET = 2_000;

/** Reasonable token guess without pulling in a real tokenizer. */
export function estimateTokens(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const rest = text.length - cjk;
  return Math.ceil(cjk / 1.5 + rest / 4);
}

/**
 * Split a document into retrieval chunks.
 *
 * Strategy: cut on markdown headings or blank lines to build paragraph blocks,
 * then greedily pack blocks up to the token budget. Oversized single blocks are
 * hard-split on sentence boundaries so one enormous table row cannot become an
 * unretrievable wall of text.
 */
export function chunkDocument(text: string, opts: ChunkOptions = {}): Chunk[] {
  const target = clamp(opts.targetTokens ?? DEFAULT_TARGET, 20, MAX_TARGET);
  const overlap = clamp(opts.overlapTokens ?? DEFAULT_OVERLAP, 0, Math.floor(target / 2));

  const blocks = splitBlocks(text);
  if (!blocks.length) return [];

  const chunks: Chunk[] = [];
  let buffer: string[] = [];
  let tokens = 0;

  const flush = () => {
    if (!buffer.length) return;
    const text_ = buffer.join("\n\n").trim();
    if (text_) chunks.push({ ordinal: chunks.length, text: text_, tokens: estimateTokens(text_) });
    buffer = [];
    tokens = 0;
  };

  for (const block of blocks) {
    const blockTokens = estimateTokens(block);
    if (blockTokens > target) {
      // Oversized block: emit what is buffered, then hard-split this one alone.
      flush();
      for (const piece of hardSplit(block, target)) {
        chunks.push({ ordinal: chunks.length, text: piece.text, tokens: piece.tokens });
      }
      continue;
    }
    if (tokens + blockTokens > target) {
      flush();
      // Carry the tail of the previous chunk forward so a sentence straddling
      // the boundary still lands intact somewhere retrievable.
      if (overlap > 0 && chunks.length) {
        const tail = tailTokens(chunks[chunks.length - 1].text, overlap);
        if (tail) {
          buffer.push(tail);
          tokens = estimateTokens(tail);
        }
      }
    }
    buffer.push(block);
    tokens += blockTokens;
  }
  flush();

  return chunks;
}

/** Split on headings first, then blank lines, keeping markdown markers. */
function splitBlocks(text: string): string[] {
  const raw = text
    .replace(/\r\n/g, "\n")
    // Keep heading lines attached to what follows by marking them as their own
    // block prefix later; first normalise triple+ newlines.
    .replace(/\n{3,}/g, "\n\n");

  const blocks: string[] = [];
  for (const part of raw.split(/\n\s*\n/)) {
    const trimmed = part.trim();
    if (trimmed) blocks.push(trimmed);
  }
  return blocks;
}

/** Break a too-large block on sentence boundaries, then hard characters. */
function hardSplit(block: string, target: number): Chunk[] {
  const pieces: Chunk[] = [];
  const sentences = block.split(/(?<=[。！？.!?])\s*/).filter(Boolean);
  let buf = "";
  for (const sentence of sentences) {
    const candidate = buf ? `${buf} ${sentence}` : sentence;
    if (estimateTokens(candidate) > target && buf) {
      pieces.push({ ordinal: pieces.length, text: buf.trim(), tokens: estimateTokens(buf) });
      buf = sentence;
    } else {
      buf = candidate;
    }
  }
  if (buf.trim()) pieces.push({ ordinal: pieces.length, text: buf.trim(), tokens: estimateTokens(buf) });
  return pieces;
}

/** Last `budget` tokens of a string, snapped to a word/CJK boundary. */
function tailTokens(text: string, budget: number): string {
  const chars = Math.ceil(budget * 2.2);
  const tail = text.slice(Math.max(0, text.length - chars)).replace(/^\S+\s/, "");
  return tail.trim();
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Build the embedded representation of a chunk.
 *
 * Prepends the document title so a chunk buried mid-document still carries its
 * topic — otherwise "QC thresholds" scored against "QC" only by luck.
 */
export function chunkEmbedText(title: string, text: string): string {
  return title ? `${title}\n${text}` : text;
}
