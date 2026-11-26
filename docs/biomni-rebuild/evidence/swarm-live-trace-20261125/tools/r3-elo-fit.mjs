import fs from "node:fs";
const D = "E:/tmp/biomni-swarm-20261125/artifacts/ws-r3";
const M = JSON.parse(fs.readFileSync(D + "/tournament_matches.json", "utf8"));
const PUB = {
  H21: 1368.398670, H11: 1335.108431, H12: 1289.580486, H16: 1264.966987,
  H15: 1258.363390, E06: 1255.354971, H23: 1244.851485, E08: 1240.167651,
  H05: 1226.680443, E01: 1215.133805, H04: 1214.693803, H24: 1211.108144,
  H03: 1208.603858, H01: 1201.395329,
};

// 变体 A：全局前 n 场用 k1
function globalPhase(ms, { start = 1200, k1 = 32, k2 = 16, n1 = 5 } = {}) {
  const r = {}; const g = (x) => (r[x] = r[x] ?? start);
  ms.forEach((m, i) => {
    const K = i < n1 ? k1 : k2;
    const ra = g(m.a), rb = g(m.b);
    const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
    const sa = m.winner === m.a ? 1 : 0;
    r[m.a] = ra + K * (sa - ea); r[m.b] = rb + K * ((1 - sa) - (1 - ea));
  });
  return r;
}
// 变体 B：每个选手自己的前 n 场用 k1
function perPlayerPhase(ms, { start = 1200, k1 = 32, k2 = 16, n1 = 5, div = 400 } = {}) {
  const r = {}, played = {};
  const g = (x) => (r[x] = r[x] ?? start);
  const p = (x) => (played[x] = played[x] ?? 0);
  for (const m of ms) {
    const ka = p(m.a) < n1 ? k1 : k2, kb = p(m.b) < n1 ? k1 : k2;
    const ra = g(m.a), rb = g(m.b);
    const ea = 1 / (1 + 10 ** ((rb - ra) / div));
    const sa = m.winner === m.a ? 1 : 0;
    r[m.a] = ra + ka * (sa - ea);
    r[m.b] = rb + kb * ((1 - sa) - (1 - ea));
    played[m.a]++; played[m.b]++;
  }
  return r;
}
const mae = (r) => Object.entries(PUB).reduce((a, [l, v]) => a + Math.abs((r[l] ?? 1200) - v), 0) / Object.keys(PUB).length;
const show = (name, r) => {
  const top = Object.entries(r).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k}:${v.toFixed(1)}`).join(" ");
  console.log(`${name.padEnd(34)} MAE=${mae(r).toFixed(3).padStart(8)}  top3 ${top}`);
  return r;
};

console.log("=== 单参数扫描");
show("A 全局 k32x5,k16", globalPhase(M));
for (const n1 of [1, 3, 5, 8]) for (const k1 of [32, 40, 48]) for (const k2 of [16, 20, 24]) {
  const r = globalPhase(M, { k1, k2, n1 });
  const v = mae(r);
  if (v < 8) console.log(`  A n1=${n1} k1=${k1} k2=${k2} MAE=${v.toFixed(3)}`);
}
console.log("\n=== 每选手前 n 场");
for (const n1 of [1, 3, 5, 8, 10]) for (const k1 of [32, 40, 48]) for (const k2 of [12, 16, 20, 24]) for (const div of [400, 480]) {
  const r = perPlayerPhase(M, { k1, k2, n1, div });
  const v = mae(r);
  if (v < 5) console.log(`  B n1=${n1} k1=${k1} k2=${k2} div=${div} MAE=${v.toFixed(3)} top ${Object.entries(r).sort((a, b) => b[1] - a[1])[0].map((x) => typeof x === "number" ? x.toFixed(1) : x).join(":")}`);
}
const best = perPlayerPhase(M, { k1: 32, k2: 16, n1: 5 });
show("B n1=5 k32/k16 div400", best);
const r = perPlayerPhase(M, { k1: 32, k2: 16, n1: 5 });
console.log("\nB 逐条比对:");
for (const [l, v] of Object.entries(PUB)) console.log(`${l} pub=${v.toFixed(3)} calc=${(r[l] ?? 1200).toFixed(3)} d=${((r[l] ?? 1200) - v).toFixed(3)}`);
