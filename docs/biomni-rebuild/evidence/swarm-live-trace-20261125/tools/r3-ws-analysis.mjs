import fs from "node:fs";
const D = "E:/tmp/biomni-swarm-20261125/artifacts/ws-r3";
const M = JSON.parse(fs.readFileSync(D + "/tournament_matches.json", "utf8"));
const LAB = JSON.parse(fs.readFileSync(D + "/hypotheses_all_labeled.json", "utf8"));
const load = (n) => {
  const j = JSON.parse(fs.readFileSync(`${D}/reviews/${n}.json`, "utf8"));
  const list = Array.isArray(j) ? j : j.reviews;
  return { name: n, shape: Array.isArray(j) ? "bare-array" : "wrapped", assigned: j.assigned, list };
};
const R = ["reviewer_a", "reviewer_b", "reviewer_c", "reviewer_d"].map(load);

const pairKey = (m) => [m.a, m.b].sort().join("|");
const hOnly = M.filter((m) => m.a[0] === "H" && m.b[0] === "H");
console.log("=== 账本");
console.log("matches", M.length, "| H×H", hOnly.length, "| 含 E", M.length - hOnly.length);
console.log("unique pairs all", new Set(M.map(pairKey)).size, "| unique H×H", new Set(hOnly.map(pairKey)).size);
console.log("dups(all):", JSON.stringify(Object.entries(M.reduce((a, m) => (a[pairKey(m)] = (a[pairKey(m)] || 0) + 1, a), {})).filter(([, v]) => v > 1)));

console.log("\n=== 评审");
for (const r of R) {
  const sc = r.list.map((x) => (x.novelty + x.correctness + x.testability + x.feasibility) / 4);
  const vd = {}; r.list.forEach((x) => (vd[x.verdict] = (vd[x.verdict] || 0) + 1));
  console.log(`${r.name}: shape=${r.shape} n=${r.list.length} assigned=${r.assigned ? r.assigned.length : "n/a"}`);
  console.log(`   labels ${r.list.map((x) => x.label).join(",")}`);
  console.log(`   mean ${(sc.reduce((a, b) => a + b, 0) / sc.length).toFixed(3)} range ${Math.min(...sc).toFixed(2)}-${Math.max(...sc).toFixed(2)} verdicts ${JSON.stringify(vd)}`);
}
const all = R.flatMap((r) => r.list);
const covered = new Set(all.map((x) => x.label));
console.log("\ncovered", covered.size, "| missing:", Object.keys(LAB).filter((k) => !covered.has(k)).join(",") || "none");
const dup = all.reduce((a, x) => (a[x.label] = (a[x.label] || 0) + 1, a), {});
console.log("reviewed twice:", Object.entries(dup).filter(([, v]) => v > 1).map(([k, v]) => `${k}×${v}`).join(",") || "none");

// 评审是否与比较结果一致：用 review 均分预测 winner
const score = {}; all.forEach((x) => (score[x.label] = (x.novelty + x.correctness + x.testability + x.feasibility) / 4));
let agree = 0, tot = 0;
for (const m of M) {
  if (score[m.a] == null || score[m.b] == null || score[m.a] === score[m.b]) continue;
  tot++;
  const pred = score[m.a] > score[m.b] ? m.a : m.b;
  if (pred === m.winner) agree++;
}
console.log(`\n评委均分预测 winner 命中 ${agree}/${tot} = ${(100 * agree / tot).toFixed(1)}%`);

// Elo
function elo(ms, K, start = 1200, reverse = false) {
  const r = {}; const g = (x) => (r[x] = r[x] ?? start);
  const list = reverse ? ms.slice().reverse() : ms;
  for (const m of list) {
    const ra = g(m.a), rb = g(m.b);
    const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
    const sa = m.winner === m.a ? 1 : 0;
    r[m.a] = ra + K * (sa - ea); r[m.b] = rb + K * ((1 - sa) - (1 - ea));
  }
  return r;
}
for (const K of [16, 24, 32]) {
  for (const rev of [false, true]) {
    const r = elo(M, K, 1200, rev);
    const rank = Object.entries(r).sort((a, b) => b[1] - a[1]);
    console.log(`K=${K}${rev ? " rev" : ""} top6 ${rank.slice(0, 6).map(([k, v]) => `${k}:${v.toFixed(0)}`).join(" ")} | last ${rank.slice(-2).map(([k, v]) => `${k}:${v.toFixed(0)}`).join(" ")}`);
  }
}
fs.writeFileSync("E:/tmp/biomni-swarm-20261125/reports/r3-elo-models.json", JSON.stringify({
  K32: elo(M, 32), K16: elo(M, 16), K24: elo(M, 24),
}, null, 1));
