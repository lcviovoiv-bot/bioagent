import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { join } from "path";

import { excelBufferToKnowledgeDocs } from "@/lib/excel-knowledge";

export type KnowledgeDoc = { id: string; title: string; body: string; file: string };
export type KnowledgeSaveResult = { file: string; title: string; warning?: string };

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

export function listKnowledge(): KnowledgeDoc[] {
  if (cache) return cache;
  mkdirSync(dir(), { recursive: true });
  cache = readdirSync(dir())
    .filter((f) => f.endsWith(".md"))
    .sort((a, b) => statSync(join(dir(), b)).mtimeMs - statSync(join(dir(), a)).mtimeMs)
    .map((file) => {
      const body = readFileSync(join(dir(), file), "utf8");
      const title = body.split("\n")[0]?.replace(/^#\s*/, "") || file;
      return { id: file.replace(/\.md$/, ""), title, body, file };
    });
  return cache;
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
  const keys = knowledgeQueryKeys(q);
  if (!keys.length) return body.slice(0, maxChars);
  if (body.length <= maxChars) return body;

  const lines = body.split("\n");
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

  if (!scored.length) return body.slice(0, maxChars);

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

export function searchKnowledge(q: string, limit = 4) {
  const docs = listKnowledge();
  const keyList = knowledgeQueryKeys(q);
  if (!keyList.length) return docs.slice(0, limit);
  const scored = docs
    .map((d) => {
      const text = `${d.title}\n${d.body}`;
      let score = 0;
      for (const k of keyList) {
        if (!k) continue;
        if (text.includes(k)) score += Math.min(k.length, 6);
        if (d.title.includes(k)) score += 6;
      }
      return { ...d, score };
    })
    .filter((d) => d.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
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

export function writeKnowledgeFile(file: string, body: string) {
  mkdirSync(dir(), { recursive: true });
  const base = file.replace(/^.*[/\\]/, "");
  if (!base.endsWith(".md")) {
    throw new KnowledgeUploadError("知识库文件名无效");
  }
  writeFileSync(join(dir(), base), body.endsWith("\n") ? body : `${body}\n`, "utf8");
  invalidateKnowledgeCache();
  return { file: base, title: body.split("\n")[0]?.replace(/^#\s*/, "") || base };
}

export function saveKnowledge(title: string, body: string): KnowledgeSaveResult {
  mkdirSync(dir(), { recursive: true });
  const slug = slugFromTitle(title);
  let file = `${Date.now()}-${slug}.md`;
  for (let i = 2; existsSync(join(dir(), file)); i++) {
    file = `${Date.now()}-${slug}-${i}.md`;
  }
  const text = body.trim().startsWith("#") ? body.trim() + "\n" : `# ${title.trim()}\n\n${body.trim()}\n`;
  writeFileSync(join(dir(), file), text, "utf8");
  invalidateKnowledgeCache();
  return { file, title: title.trim() };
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

export async function saveKnowledgeUpload(input: { name: string; buffer: Buffer }): Promise<KnowledgeSaveResult[]> {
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
        const saved = saveKnowledge(d.title, d.body);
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

  const heading = body.split("\n")[0]?.replace(/^#\s*/, "").trim();
  const title = heading || stemFromFilename(rawName);
  return [saveKnowledge(title, body)];
}
