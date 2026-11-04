import { readdirSync } from "fs";
import { lexicalScore, normalizeQuery } from "@/lib/agent/text";
import { readTextSync, refFor, rootPath } from "@/lib/data-service/io";

export type KnowHowDoc = {
  id: string;
  title: string;
  tags: string[];
  body: string;
};

export type KnowHowHit = {
  id: string;
  title: string;
  score: number;
  snippet: string;
};

/** The RAG corpus is the `knowledge` root of the data service. */
function knowledgeDir() {
  return rootPath("knowledge");
}

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  if (!raw.startsWith("---")) return { meta: {}, body: raw };
  const end = raw.indexOf("\n---", 3);
  if (end < 0) return { meta: {}, body: raw };
  const fm = raw.slice(3, end).trim();
  const body = raw.slice(end + 4).replace(/^\s+/, "");
  const meta: Record<string, string> = {};
  for (const line of fm.split("\n")) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    meta[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^\[|\]$/g, "");
  }
  return { meta, body };
}

let cache: KnowHowDoc[] | null = null;

export function loadKnowHowDocs(force = false): KnowHowDoc[] {
  if (cache && !force) return cache;
  const dir = knowledgeDir();
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".md"));
  } catch {
    cache = [];
    return cache;
  }
  cache = names.map((name) => {
    const raw = readTextSync(refFor("knowledge", name));
    const { meta, body } = parseFrontmatter(raw);
    const id = meta.id || name.replace(/\.md$/, "");
    const title = meta.title || id;
    const tags = (meta.tags || "")
      .split(",")
      .map((t) => t.trim().replace(/^\[|\]$/g, ""))
      .filter(Boolean);
    return { id, title, tags, body };
  });
  return cache;
}

export function searchKnowHow(query: string, limit = 2): KnowHowHit[] {
  const q = normalizeQuery(query);
  const docs = loadKnowHowDocs();
  const hits = docs
    .map((d) => {
      const score = lexicalScore(q, [d.id, d.title, ...d.tags], d.tags) + bodyBonus(q, d.body);
      return { id: d.id, title: d.title, score, snippet: snippetFor(d.body, q) };
    })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return hits;
}

function bodyBonus(q: string, body: string): number {
  const b = body.toLowerCase();
  let n = 0;
  for (const tok of q.split(" ")) {
    if (tok.length >= 2 && b.includes(tok)) n += 2;
  }
  return n;
}

function snippetFor(body: string, q: string): string {
  const lines = body
    .split(/\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("|") && !l.startsWith("---"));
  const hit = lines.find((l) => q.split(" ").some((t) => t.length > 1 && l.toLowerCase().includes(t)));
  const text = (hit || lines[0] || "").replace(/\s+/g, " ");
  return text.slice(0, 180);
}

export function formatCitations(hits: KnowHowHit[]): string {
  if (!hits.length) return "";
  return `依据：${hits.map((h) => `《${h.title}》`).join("、")}。`;
}
