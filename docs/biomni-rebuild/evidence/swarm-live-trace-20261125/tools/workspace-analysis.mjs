import fs from "node:fs";

const W = "E:/tmp/biomni-swarm-20261125/workspace";
const load = (t) => JSON.parse(fs.readFileSync(`${W}/${t}.json`, "utf8"));

const r1 = load("r1");
const r2 = load("r2");
const r3 = load("r3");

console.log("=== r1 顶层分布 ===");
const top = {};
for (const f of r1) {
  const seg = f.path.split("/");
  const k = seg.length === 1 ? "(root)" : seg[0];
  top[k] = (top[k] || 0) + 1;
}
console.log(JSON.stringify(top));

console.log("\n=== r1 diseases 每个器官系统下 ===");
const sys = {};
for (const f of r1) {
  const seg = f.path.split("/");
  if (seg[0] === "diseases" && seg.length >= 3) {
    const key = seg[1];
    sys[key] = sys[key] || { dirs: new Set(), files: 0 };
    sys[key].files++;
    if (seg.length === 4) sys[key].dirs.add(seg[2]);
    else if (seg.length === 3) sys[key].dirs.add("(file)");
  }
}
for (const [k, v] of Object.entries(sys)) console.log(`  ${k}: dirs=${v.dirs.size} files=${v.files}`);

console.log("\n=== r1 单个疾病目录的典型文件 ===");
const byDisease = {};
for (const f of r1) {
  const seg = f.path.split("/");
  if (seg[0] === "diseases" && seg.length >= 3) {
    const key = seg.slice(0, 3).join("/");
    (byDisease[key] = byDisease[key] || []).push(f);
  }
}
const sample = Object.entries(byDisease)[0];
console.log(`  ${sample[0]} -> ${sample[1].length} files`);
sample[1].slice(0, 15).forEach((f) => console.log(`    ${String(f.size).padStart(8)} ${f.mtime.slice(11, 19)} ${f.path.split("/").slice(3).join("/")}`));

const counts = Object.entries(byDisease).map(([k, v]) => v.length);
const hist = {};
counts.forEach((c) => (hist[c] = (hist[c] || 0) + 1));
console.log("  每疾病目录文件数分布:", JSON.stringify(hist));

console.log("\n=== r1 零 session 的 8 个疾病是否有文件 ===");
const zero = ["loeys-dietz", "brugada", "cpvt", "romano-ward", "arrhythmogenic", "williams", "hypoplastic-left-heart", "lvnc"];
for (const z of zero) {
  const hit = r1.filter((f) => f.path.toLowerCase().includes(z));
  console.log(`  ${z}: ${hit.length} files ${hit.length ? "→ " + hit[0].path : ""}`);
}

console.log("\n=== r1 chapters 写入时刻 ===");
r1.filter((f) => f.path.startsWith("chapters/")).forEach((f) => console.log(`  ${f.mtime.slice(11, 19)} ${String(f.size).padStart(7)} ${f.path}`));

console.log("\n=== r2 round 分布 ===");
const rounds = {};
for (const f of r2) {
  const m = /round(\d)/i.exec(f.path);
  const k = m ? `R${m[1]}` : "other";
  rounds[k] = rounds[k] || { n: 0, first: f.mtime, last: f.mtime };
  rounds[k].n++;
  if (f.mtime < rounds[k].first) rounds[k].first = f.mtime;
  if (f.mtime > rounds[k].last) rounds[k].last = f.mtime;
}
for (const k of Object.keys(rounds).sort()) {
  const v = rounds[k];
  console.log(`  ${k}: files=${v.n} ${v.first.slice(0, 19)} -> ${v.last.slice(0, 19)}`);
}

console.log("\n=== r3 全部 18 个文件 ===");
r3.forEach((f) => console.log(`  ${f.mtime.slice(11, 19)} ${String(f.size).padStart(7)} ${f.path}`));

console.log("\n=== r1 CONVENTIONS.md ===");
r1.filter((f) => /CONVENTIONS/i.test(f.path)).forEach((f) => console.log(`  ${f.mtime} ${f.size}b ${f.path}`));
