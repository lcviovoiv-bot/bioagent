import fs from "node:fs";
import path from "node:path";
const DIR = "E:/tmp/biomni-swarm-20261125/frontend/chunks";
const hits = new Map();
const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".js"));
for (const f of files) {
  const s = fs.readFileSync(path.join(DIR, f), "utf8");
  // 抓取所有疑似 API 路径字面量（含模板占位）
  const re = /["'`](\/[a-z0-9_\-\/${}.\[\]]{3,120})["'`]/gi;
  let m;
  while ((m = re.exec(s))) {
    const p = m[1];
    if (!/swarm|replay|workspace|child-tree|task-channel|subagent/i.test(p)) continue;
    const key = p;
    if (!hits.has(key)) hits.set(key, new Set());
    hits.get(key).add(f);
  }
}
const rows = [...hits.entries()].sort((a, b) => a[0].localeCompare(b[0]));
for (const [p, fs_] of rows) console.log(p.padEnd(70), [...fs_].slice(0, 3).join(","));
console.log("\ntotal distinct paths:", rows.length);
