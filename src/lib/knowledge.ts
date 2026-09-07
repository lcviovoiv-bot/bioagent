import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";

export type KnowledgeDoc = { id: string; title: string; body: string; file: string };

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

export function saveKnowledge(title: string, body: string) {
  mkdirSync(dir(), { recursive: true });
  const slug =
    title
      .trim()
      .replace(/[^\w\u4e00-\u9fa5-]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "note";
  const file = `${Date.now()}-${slug}.md`;
  const text = body.trim().startsWith("#") ? body.trim() + "\n" : `# ${title.trim()}\n\n${body.trim()}\n`;
  writeFileSync(join(dir(), file), text, "utf8");
  invalidateKnowledgeCache();
  return { file, title: title.trim() };
}
