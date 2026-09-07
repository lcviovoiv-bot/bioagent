import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { join } from "path";

import { excelBufferToKnowledgeDocs } from "@/lib/excel-knowledge";

export type KnowledgeDoc = { id: string; title: string; body: string; file: string };
export type KnowledgeSaveResult = { file: string; title: string; warning?: string };

export const MAX_KNOWLEDGE_FILE_BYTES = 10 * 1024 * 1024;
export const ALLOWED_KNOWLEDGE_EXTS = [".md", ".txt", ".pdf", ".xlsx", ".xls"] as const;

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

export function searchKnowledge(q: string, limit = 4) {
  const docs = listKnowledge();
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
  const keyList = [...keys];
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
  return hits
    .map((d) => `### ${d.title}\n${d.body.slice(0, 1800)}`)
    .join("\n\n---\n\n");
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
    throw new KnowledgeUploadError(`${rawName} 类型不支持，仅接受 .md / .txt / .pdf / .xlsx / .xls`);
  }

  if (ext === ".xlsx" || ext === ".xls") {
    try {
      const docs = excelBufferToKnowledgeDocs(input.buffer, rawName);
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
