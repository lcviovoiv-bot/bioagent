import { readFileSync, readdirSync } from "fs";
import { join } from "path";

let cache: { title: string; body: string }[] | null = null;

function load() {
  if (cache) return cache;
  const dir = join(process.cwd(), "data/knowledge");
  cache = readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => {
      const body = readFileSync(join(dir, f), "utf8");
      const title = body.split("\n")[0]?.replace(/^#\s*/, "") || f;
      return { title, body };
    });
  return cache;
}

export function searchKnowledge(q: string) {
  const docs = load();
  const keys = q
    .split(/[\s,，。？?、]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 1);
  const scored = docs
    .map((d) => {
      const text = d.title + d.body;
      const score = keys.reduce((s, k) => s + (text.includes(k) ? k.length : 0), 0);
      return { ...d, score };
    })
    .filter((d) => d.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, 3);
}
