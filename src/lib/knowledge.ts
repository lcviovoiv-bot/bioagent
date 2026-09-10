import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { join } from "path";

import { excelBufferToKnowledgeDocs } from "@/lib/excel-knowledge";

export const KNOWLEDGE_CATEGORIES = ["试剂耗材", "分析测试", "通用"] as const;
export type KnowledgeCategory = (typeof KNOWLEDGE_CATEGORIES)[number];

export type KnowledgeDoc = {
  id: string;
  title: string;
  body: string;
  file: string;
  category: KnowledgeCategory;
};
export type KnowledgeSaveResult = {
  file: string;
  title: string;
  category: KnowledgeCategory;
  warning?: string;
};

export const MAX_KNOWLEDGE_FILE_BYTES = 10 * 1024 * 1024;
export const ALLOWED_KNOWLEDGE_EXTS = [".md", ".txt", ".pdf", ".docx", ".xlsx", ".xls"] as const;

export class KnowledgeUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KnowledgeUploadError";
  }
}

const dir = () => join(process.cwd(), "data/knowledge");

let cache: KnowledgeDoc[] | null = null;

export function invalidateKnowledgeCache() {
  cache = null;
}

export function normalizeKnowledgeCategory(raw?: string | null): KnowledgeCategory | null {
  if (!raw) return null;
  const t = raw.trim();
  if ((KNOWLEDGE_CATEGORIES as readonly string[]).includes(t)) return t as KnowledgeCategory;
  const lower = t.toLowerCase();
  if (/试剂|耗材|brand|aladdin|product/.test(lower)) return "试剂耗材";
  if (/分析|测试|检测|sem|icp|取样|sampling/.test(lower)) return "分析测试";
  if (/通用|政策|faq|退货|开票|运费|shipping|invoice|return/.test(lower)) return "通用";
  return null;
}

/** Strip persisted category meta so title/preview stay clean for RAG & UI. */
export function stripKnowledgeMeta(body: string): string {
  let t = body.replace(/^\uFEFF/, "");
  t = t.replace(/^\s*<!--\s*category:\s*[^>]*-->\s*/i, "");
  if (t.startsWith("---")) {
    const end = t.indexOf("\n---", 3);
    if (end >= 0) {
      const fm = t.slice(3, end);
      if (/^\s*category\s*:/m.test(fm) && !/^\s*(title|id)\s*:/m.test(fm)) {
        t = t.slice(end + 4).replace(/^\r?\n+/, "");
      }
    }
  }
  return t;
}

export function parseCategoryFromBody(body: string): KnowledgeCategory | null {
  const html = body.match(/<!--\s*category:\s*([^->]+?)\s*-->/i);
  if (html) {
    const c = normalizeKnowledgeCategory(html[1]);
    if (c) return c;
  }
  if (body.trimStart().startsWith("---")) {
    const raw = body.trimStart();
    const end = raw.indexOf("\n---", 3);
    if (end > 0) {
      const fm = raw.slice(3, end);
      const m = fm.match(/^\s*category\s*:\s*(.+)\s*$/m);
      if (m) {
        const c = normalizeKnowledgeCategory(m[1].replace(/^["']|["']$/g, ""));
        if (c) return c;
      }
    }
  }
  const firstLine = body.split(/\r?\n/, 1)[0] || "";
  const tag = firstLine.match(/^\s*(?:#\s*)?(?:category|分类)\s*[:：]\s*(.+)\s*$/i);
  if (tag) {
    const c = normalizeKnowledgeCategory(tag[1]);
    if (c) return c;
  }
  return null;
}

/** Filename / path heuristics — fallback when no explicit tag. */
export function inferCategoryFromFile(file: string): KnowledgeCategory | null {
  const base = file.replace(/^.*[/\\]/, "").replace(/\.md$/i, "").toLowerCase();
  if (/^sem[-_]|[-_]sem$|sampling|取样|分析测试|检测委托|预约须知|仪器详情/.test(base)) {
    return "分析测试";
  }
  if (/brand|aladdin|product-import|试剂|耗材|色谱柱/.test(base)) {
    return "试剂耗材";
  }
  if (/return|invoice|faq|shipping|退货|开票|运费|冷链政策/.test(base)) {
    return "通用";
  }
  return null;
}

function inferCategoryFromText(text: string): KnowledgeCategory | null {
  const s = text.slice(0, 800);
  if (/SEM|扫描电镜|分析测试|取样须知|检测委托|仪器详情|预约须知/.test(s)) return "分析测试";
  if (/阿拉丁|品牌对照|试剂耗材|货号|CAS|产品目录/.test(s) && !/退货|开票|运费/.test(s.slice(0, 80))) {
    return "试剂耗材";
  }
  if (/退货|售后|开票|发票|运费|冷链|FAQ|常见问题/.test(s)) return "通用";
  return null;
}

export function resolveKnowledgeCategory(input: {
  file?: string;
  title?: string;
  body?: string;
  category?: string | null;
}): KnowledgeCategory {
  return (
    normalizeKnowledgeCategory(input.category) ||
    parseCategoryFromBody(input.body || "") ||
    (input.file ? inferCategoryFromFile(input.file) : null) ||
    inferCategoryFromText(`${input.title || ""}\n${input.body || ""}`) ||
    "通用"
  );
}

export function withCategoryHeader(body: string, category: KnowledgeCategory): string {
  const stripped = stripKnowledgeMeta(body).trim();
  const core = stripped.endsWith("\n") ? stripped : `${stripped}\n`;
  return `<!-- category: ${category} -->\n\n${core}`;
}

function titleFromBody(body: string, fallback: string): string {
  const plain = stripKnowledgeMeta(body);
  const line = plain.split(/\r?\n/).find((l) => l.trim()) || "";
  return line.replace(/^#\s*/, "").trim() || fallback;
}

export function listKnowledge(opts?: { category?: string | null }): KnowledgeDoc[] {
  if (!cache) {
    mkdirSync(dir(), { recursive: true });
    cache = readdirSync(dir())
      .filter((f) => f.endsWith(".md"))
      .sort((a, b) => statSync(join(dir(), b)).mtimeMs - statSync(join(dir(), a)).mtimeMs)
      .map((file) => {
        const body = readFileSync(join(dir(), file), "utf8");
        const title = titleFromBody(body, file);
        const category = resolveKnowledgeCategory({ file, title, body });
        return { id: file.replace(/\.md$/, ""), title, body, file, category };
      });
  }
  const filter = normalizeKnowledgeCategory(opts?.category);
  if (!filter) return cache;
  return cache.filter((d) => d.category === filter);
}

export function knowledgeQueryKeys(q: string): string[] {
  const keys = new Set<string>();
  for (const part of q.split(/[\s,，。？?、；;！!：:]+/)) {
    const t = part.trim();
    if (t.length >= 1) keys.add(t);
  }
  const compact = q.replace(/\s+/g, "");
  for (let i = 0; i < compact.length; i++) {
    const two = compact.slice(i, i + 2);
    const three = compact.slice(i, i + 3);
    if (/[\u4e00-\u9fa5]{2}/.test(two)) keys.add(two);
    if (/[\u4e00-\u9fa5]{3}/.test(three)) keys.add(three);
  }
  return [...keys];
}

export function excerptKnowledge(body: string, q: string, maxChars = 1800): string {
  const plain = stripKnowledgeMeta(body);
  const keys = knowledgeQueryKeys(q);
  if (!keys.length) return plain.slice(0, maxChars);
  if (plain.length <= maxChars) return plain;

  const lines = plain.split("\n");
  const headerIdx = lines.findIndex((l) => l.startsWith("|") && !/^\|\s*-+/.test(l));
  const preface = (headerIdx >= 0 ? lines.slice(0, headerIdx) : lines.slice(0, 12))
    .join("\n")
    .trim();
  const header = headerIdx >= 0 ? lines[headerIdx] : "";
  const sep = headerIdx >= 0 && lines[headerIdx + 1]?.includes("---") ? lines[headerIdx + 1] : "";
  const dataStart = headerIdx >= 0 ? headerIdx + (sep ? 2 : 1) : 0;
  const dataLines = headerIdx >= 0 ? lines.slice(dataStart).filter((l) => l.startsWith("|")) : lines;

  const scored = dataLines
    .map((line) => {
      let score = 0;
      for (const k of keys) {
        if (k && line.includes(k)) score += k.length;
      }
      return { line, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  if (!scored.length) return plain.slice(0, maxChars);

  const chunks: string[] = [];
  if (preface) chunks.push(preface);
  if (header) chunks.push(header);
  if (sep) chunks.push(sep);
  let used = chunks.join("\n").length;
  for (const row of scored) {
    if (used + row.line.length + 1 > maxChars) break;
    chunks.push(row.line);
    used += row.line.length + 1;
  }
  if (chunks.length <= (preface ? 1 : 0) + (header ? 1 : 0) + (sep ? 1 : 0)) {
    const first = scored[0].line;
    return `${chunks.join("\n")}\n${first}`.slice(0, maxChars);
  }
  return chunks.join("\n");
}

function categoryBoostForQuery(q: string, category: KnowledgeCategory): number {
  if (/SEM|扫描电镜|取样|分析测试|检测委托|仪器|预约须知|拉曼|Raman|ICP/.test(q) && category === "分析测试")
    return 3;
  if (/试剂|耗材|阿拉丁|品牌|CAS|货号|色谱柱/.test(q) && category === "试剂耗材") return 3;
  if (/退货|售后|开票|发票|运费|冷链|FAQ|常见问题/.test(q) && category === "通用") return 2;
  return 0;
}

/** 「拉曼 预约须知」/「SEM 仪器详情」→ 只保留对应仪器 + 文档类型的知识条目。 */
function scopeInstrumentDocHits<T extends { title: string; file: string; score: number }>(
  q: string,
  scored: T[],
): T[] {
  const wantsBooking = /预约须知/.test(q);
  const wantsInstrument = /仪器详情/.test(q);
  if (!wantsBooking && !wantsInstrument) return scored;

  const tip = q
    .replace(/预约须知|仪器详情/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!tip) return scored;

  const kindRe = wantsBooking
    ? /预约须知|booking-notes|booking_notes/
    : /仪器详情|instrument-details|instrument_details/;

  const filtered = scored.filter((d) => {
    const hay = `${d.title}\n${d.file}`.toLowerCase();
    if (!kindRe.test(hay)) return false;
    if (hay.includes(tip)) return true;
    // token fallback: 拉曼 / Raman / SEM / ICP …
    const tokens = tip.split(/[\s、，,]+/).filter((t) => t.length >= 2);
    return tokens.some((t) => hay.includes(t));
  });

  if (!filtered.length) return scored;
  // Prefer exact title/file match on tip, then score
  return filtered.sort((a, b) => {
    const aHay = `${a.title} ${a.file}`.toLowerCase();
    const bHay = `${b.title} ${b.file}`.toLowerCase();
    const aExact = aHay.includes(tip) ? 1 : 0;
    const bExact = bHay.includes(tip) ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    return b.score - a.score;
  });
}

export function searchKnowledge(q: string, limit = 4) {
  // RAG stays global across categories; only lightly boost matching category.
  const docs = listKnowledge();
  const keyList = knowledgeQueryKeys(q);
  if (!keyList.length) return docs.slice(0, limit);
  const scored = docs
    .map((d) => {
      const text = `${d.title}\n${stripKnowledgeMeta(d.body)}`;
      let score = 0;
      for (const k of keyList) {
        if (!k) continue;
        if (text.includes(k)) score += Math.min(k.length, 6);
        if (d.title.includes(k)) score += 6;
      }
      if (score > 0) score += categoryBoostForQuery(q, d.category);
      return { ...d, score };
    })
    .filter((d) => d.score > 0)
    .sort((a, b) => b.score - a.score);

  const scoped = scopeInstrumentDocHits(q, scored);
  // Intake 「预约须知 / 仪器详情」按钮：只返回该项目对应的一条知识库正文
  const capped = /预约须知|仪器详情/.test(q) ? Math.min(limit, 1) : limit;
  return scoped.slice(0, capped);
}

export function formatKnowledgeForPrompt(q: string) {
  const hits = searchKnowledge(q, 4);
  if (!hits.length) return "（知识库未命中与本问题直接相关的条目。不要编造政策或价格。）";
  return hits.map((d) => `### ${d.title}\n${excerptKnowledge(d.body, q, 1800)}`).join("\n\n---\n\n");
}

function slugFromTitle(title: string) {
  return (
    title
      .trim()
      .replace(/[^\w\u4e00-\u9fa5-]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "note"
  );
}

export function writeKnowledgeFile(
  file: string,
  body: string,
  category?: string | null,
): KnowledgeSaveResult {
  mkdirSync(dir(), { recursive: true });
  const base = file.replace(/^.*[/\\]/, "");
  if (!base.endsWith(".md")) {
    throw new KnowledgeUploadError("知识库文件名无效");
  }
  const title = titleFromBody(body, base);
  const cat = resolveKnowledgeCategory({ file: base, title, body, category });
  const text = withCategoryHeader(body.endsWith("\n") ? body : `${body}\n`, cat);
  writeFileSync(join(dir(), base), text.endsWith("\n") ? text : `${text}\n`, "utf8");
  invalidateKnowledgeCache();
  return { file: base, title, category: cat };
}

export function saveKnowledge(
  title: string,
  body: string,
  category?: string | null,
): KnowledgeSaveResult {
  mkdirSync(dir(), { recursive: true });
  const slug = slugFromTitle(title);
  let file = `${Date.now()}-${slug}.md`;
  for (let i = 2; existsSync(join(dir(), file)); i++) {
    file = `${Date.now()}-${slug}-${i}.md`;
  }
  const raw = body.trim().startsWith("#")
    ? `${body.trim()}\n`
    : `# ${title.trim()}\n\n${body.trim()}\n`;
  const cat = resolveKnowledgeCategory({ file, title: title.trim(), body: raw, category });
  const text = withCategoryHeader(raw, cat);
  writeFileSync(join(dir(), file), text.endsWith("\n") ? text : `${text}\n`, "utf8");
  invalidateKnowledgeCache();
  return { file, title: title.trim(), category: cat };
}

function fileExt(name: string) {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i).toLowerCase() : "";
}

function stemFromFilename(name: string) {
  const base = name.replace(/^.*[/\\]/, "");
  const i = base.lastIndexOf(".");
  return (i > 0 ? base.slice(0, i) : base).trim() || "未命名文档";
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  try {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const { text } = await extractText(pdf, { mergePages: true });
    const joined = Array.isArray(text) ? text.join("\n\n") : String(text || "");
    return joined.replace(/\u0000/g, "").trim();
  } catch {
    throw new KnowledgeUploadError("PDF 解析失败，请改用 Markdown 或纯文本");
  }
}

async function extractDocxText(buffer: Buffer): Promise<string> {
  try {
    const mammoth = await import("mammoth");
    const result = await mammoth.convertToMarkdown({ buffer });
    let md = String(result.value || "")
      .replace(/\u0000/g, "")
      // mammoth escapes markdown punctuation; undo so RAG phrase search works
      .replace(/\\([\\`*_{}\[\]()#+.!|-])/g, "$1")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (md) return md;
    const plain = await mammoth.extractRawText({ buffer });
    return String(plain.value || "")
      .replace(/\u0000/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } catch {
    throw new KnowledgeUploadError("Word (.docx) 解析失败，请改用 Markdown 或纯文本");
  }
}

export async function saveKnowledgeUpload(input: {
  name: string;
  buffer: Buffer;
  category?: string | null;
}): Promise<KnowledgeSaveResult[]> {
  const rawName = input.name.replace(/^.*[/\\]/, "") || "upload";
  if (!input.buffer.length) {
    throw new KnowledgeUploadError(`${rawName} 文件为空`);
  }
  if (input.buffer.length > MAX_KNOWLEDGE_FILE_BYTES) {
    throw new KnowledgeUploadError(`${rawName} 超过 10MB 上限`);
  }

  const ext = fileExt(rawName);
  if (!(ALLOWED_KNOWLEDGE_EXTS as readonly string[]).includes(ext)) {
    throw new KnowledgeUploadError(`${rawName} 类型不支持，仅接受 .md / .txt / .pdf / .docx / .xlsx / .xls`);
  }

  const preferred =
    normalizeKnowledgeCategory(input.category) ||
    inferCategoryFromFile(rawName) ||
    null;

  if (ext === ".xlsx" || ext === ".xls") {
    try {
      const { tryParseExcelCatalog, upsertCatalogRows, catalogNoteMarkdown } = await import("@/lib/catalog-import");
      const catalogRows = tryParseExcelCatalog(input.buffer, rawName);
      if (catalogRows && catalogRows.length) {
        const imported = await upsertCatalogRows(catalogRows, rawName);
        const note = catalogNoteMarkdown(imported);
        const saved = saveKnowledge(
          `已导入商品目录（${imported.brands.join("、") || stemFromFilename(rawName)}）`,
          note,
          preferred || "试剂耗材",
        );
        return [
          {
            ...saved,
            warning: `已写入商品目录 ${imported.upserted} 条（FTS 索引），知识库仅保留本条备忘，未把全表拆进 Markdown。`,
          },
        ];
      }
      const docs = excelBufferToKnowledgeDocs(input.buffer, rawName, {
        forceAladdin: /阿拉丁|aladdin|sheet1_\d+/i.test(rawName),
        catalogTitle: /sheet1_\d+/i.test(rawName) ? `阿拉丁产品目录（${stemFromFilename(rawName)}）` : undefined,
      });
      return docs.map((d) => {
        const saved = saveKnowledge(d.title, d.body, preferred || "试剂耗材");
        return d.warning ? { ...saved, warning: d.warning } : saved;
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : `${rawName} Excel 解析失败`;
      throw new KnowledgeUploadError(message);
    }
  }

  let body: string;
  if (ext === ".pdf") {
    body = await extractPdfText(input.buffer);
    if (!body) {
      throw new KnowledgeUploadError(`${rawName} 未能提取到文本（可能是扫描件），请改用 .md 或 .txt`);
    }
  } else if (ext === ".docx") {
    body = await extractDocxText(input.buffer);
    if (!body) {
      throw new KnowledgeUploadError(`${rawName} 未能提取到文本，请改用 .md 或 .txt`);
    }
  } else {
    body = input.buffer.toString("utf8").replace(/^\uFEFF/, "").trim();
    if (!body) {
      throw new KnowledgeUploadError(`${rawName} 内容为空`);
    }
  }

  const title = titleFromBody(body, stemFromFilename(rawName));
  return [saveKnowledge(title, body, preferred)];
}
