import fs from "node:fs";
const D = "E:/tmp/biomni-swarm-20261125/artifacts/ws-r3";
const M = JSON.parse(fs.readFileSync(D + "/tournament_matches.json", "utf8"));

// 报告自述规则：start 1200, K=32 first five matches, K=16 afterwards
function elo(ms, { start = 1200, k1 = 32, k2 = 16, n1 = 5 } = {}) {
  const r = {};
  const g = (x) => (r[x] = r[x] ?? start);
  ms.forEach((m, i) => {
    const K = i < n1 ? k1 : k2;
    const ra = g(m.a), rb = g(m.b);
    const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
    const sa = m.winner === m.a ? 1 : 0;
    r[m.a] = ra + K * (sa - ea);
    r[m.b] = rb + K * ((1 - sa) - (1 - ea));
  });
  return r;
}

const PUB = {
  H21: 1368.398670, H11: 1335.108431, H12: 1289.580486, H16: 1264.966987,
  H15: 1258.363390, E06: 1255.354971, H23: 1244.851485, E08: 1240.167651,
  H05: 1226.680443, E01: 1215.133805, H04: 1214.693803, H24: 1211.108144,
  H03: 1208.603858, H01: 1201.395329,
};
const model = elo(M);
let maxErr = 0;
console.log("label   published     computed      diff");
for (const [l, v] of Object.entries(PUB)) {
  const c = model[l];
  const d = c - v;
  maxErr = Math.max(maxErr, Math.abs(d));
  console.log(`${l}  ${v.toFixed(6)}  ${c.toFixed(6)}  ${d >= 0 ? "+" : ""}${d.toFixed(6)}`);
}
console.log(`\nmax |diff| over ${Object.keys(PUB).length} labels = ${maxErr.toExponential(3)}`);

// 敏感性：换 K 组合看是否只有一解
const combos = [];
for (const k1 of [16, 24, 32, 40]) for (const k2 of [8, 16, 24, 32]) for (const n1 of [0, 5, 10]) {
  const r = elo(M, { k1, k2, n1 });
  const err = Object.entries(PUB).reduce((a, [l, v]) => a + Math.abs(r[l] - v), 0) / Object.keys(PUB).length;
  combos.push({ k1, k2, n1, mae: err });
}
combos.sort((a, b) => a.mae - b.mae);
console.log("\nbest 5 (k1,k2,n1,MAE):");
combos.slice(0, 5).forEach((c) => console.log(`  k1=${c.k1} k2=${c.k2} n1=${c.n1}  MAE=${c.mae.toFixed(4)}`));

// 全 33 排序（用复算值）
const rank = Object.entries(model).sort((a, b) => b[1] - a[1]);
console.log("\n复算全表 33 条：");
rank.forEach(([l, v], i) => console.log(`${String(i + 1).padStart(2)} ${l} ${v.toFixed(3)}`));
fs.writeFileSync("E:/tmp/biomni-swarm-20261125/reports/r3-elo-repro.json", JSON.stringify({ rule: "start1200,k32x5,k16", elo: Object.fromEntries(rank), maxAbsErr: maxErr }, null, 1));
