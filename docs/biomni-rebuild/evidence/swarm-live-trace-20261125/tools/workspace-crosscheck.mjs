import fs from "node:fs";

const W = "E:/tmp/biomni-swarm-20261125/workspace";
const A = "E:/tmp/biomni-swarm-20261125/api";
const r1 = JSON.parse(fs.readFileSync(`${W}/r1.json`, "utf8"));
const r2 = JSON.parse(fs.readFileSync(`${W}/r2.json`, "utf8"));
const r3 = JSON.parse(fs.readFileSync(`${W}/r3.json`, "utf8"));

console.log("=== r3 公开产物 vs workspace 文件 ===");
const res3 = JSON.parse(fs.readFileSync(`${A}/r3_results.json`, "utf8"));
res3.results.forEach((r) => console.log(`  ${r.result_id.slice(0, 8)} ${r.name}`));
const wsNames = new Set(r3.map((f) => f.path));
console.log("  --- workspace 有但 results 没有:");
r3.filter((f) => !res3.results.some((r) => r.name.includes(f.path) || f.path.includes(r.name))).forEach((f) => console.log(`    ${f.path}`));

console.log("\n=== r1 8 个零 session 疾病按目录名重查 ===");
const cv = r1.filter((f) => f.path.startsWith("diseases/cardiovascular/"));
const cvDirs = [...new Set(cv.map((f) => f.path.split("/")[2]))];
console.log("  cardiovascular 下疾病目录:", cvDirs.length);
cvDirs.forEach((d) => console.log(`    ${d}`));

console.log("\n=== 这 10 个心血管疾病的文件明细 ===");
for (const d of cvDirs) {
  const fs2 = cv.filter((f) => f.path.split("/")[2] === d);
  const first = fs2.filter((f) => f.path.includes("/sections/")).map((f) => f.mtime).sort()[0];
  const last = fs2.map((f) => f.mtime).sort().pop();
  console.log(`  ${d.padEnd(42)} files=${String(fs2.length).padStart(2)} ${String(first).slice(11, 19)} -> ${String(last).slice(11, 19)}`);
}

console.log("\n=== r1 各疾病 sections 写入间隔（判断并行度）===");
const byD = {};
for (const f of r1) {
  const seg = f.path.split("/");
  if (seg[0] === "diseases" && seg.length === 5 && seg[3] === "sections") {
    const k = seg.slice(0, 3).join("/");
    (byD[k] = byD[k] || []).push(f.mtime);
  }
}
const spans = Object.entries(byD).map(([k, ts]) => {
  ts.sort();
  const t0 = Date.parse(ts[0]), t1 = Date.parse(ts[ts.length - 1]);
  return { k, n: ts.length, span: (t1 - t0) / 1000 };
});
spans.sort((a, b) => a.span - b.span);
console.log(`  样本 ${spans.length} 个疾病`);
console.log("  最短 5 个:", spans.slice(0, 5).map((s) => `${s.span}s(n=${s.n})`).join(", "));
console.log("  最长 5 个:", spans.slice(-5).map((s) => `${s.span}s(n=${s.n})`).join(", "));
const med = spans[Math.floor(spans.length / 2)];
console.log(`  中位数: ${med.span}s for ${med.n} sections`);
const sumSpan = spans.reduce((a, b) => a + b.span, 0) / spans.length;
console.log(`  平均跨度: ${sumSpan.toFixed(1)}s`);

console.log("\n=== r2 轮次目录与重叠核查 ===");
const r2dirs = [...new Set(r2.map((f) => f.path.split("/")[0]))];
console.log("  顶层条目:", r2dirs.join(", "));
const perRound = {};
for (const f of r2) {
  const seg = f.path.split("/");
  const key = seg[0];
  (perRound[key] = perRound[key] || []).push(f.mtime);
}
for (const k of Object.keys(perRound).sort()) {
  const ts = perRound[k].sort();
  console.log(`  ${k.padEnd(28)} n=${String(ts.length).padStart(4)} ${ts[0].slice(0, 19)} -> ${ts[ts.length - 1].slice(0, 19)}`);
}
