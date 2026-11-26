import fs from "node:fs";
const D = "E:/tmp/biomni-swarm-20261125/artifacts/ws-r3";
const M = JSON.parse(fs.readFileSync(D + "/tournament_matches.json", "utf8"));
const PUB = {
  H21: 1368.398670, H11: 1335.108431, H12: 1289.580486, H16: 1264.966987,
  H15: 1258.363390, E06: 1255.354971, H23: 1244.851485, E08: 1240.167651,
  H05: 1226.680443, E01: 1215.133805, H04: 1214.693803, H24: 1211.108144,
  H03: 1208.603858, H01: 1201.395329,
};
const LAB = Object.keys(PUB);

function run(opts) {
  const { mode, k1, k2, n1, div } = opts;
  const r = {}, played = {};
  const g = (x) => (r[x] = r[x] ?? 1200);
  const p = (x) => (played[x] = played[x] ?? 0);
  M.forEach((m, i) => {
    let ka, kb;
    if (mode === "per") { ka = p(m.a) < n1 ? k1 : k2; kb = p(m.b) < n1 ? k1 : k2; }
    else { ka = kb = i < n1 ? k1 : k2; }
    const ra = g(m.a), rb = g(m.b);
    const ea = 1 / (1 + 10 ** ((rb - ra) / div));
    const sa = m.winner === m.a ? 1 : 0;
    r[m.a] = ra + ka * (sa - ea);
    r[m.b] = rb + kb * ((1 - sa) - (1 - ea));
    played[m.a]++; played[m.b]++;
  });
  return r;
}
const mae = (r) => LAB.reduce((a, l) => a + Math.abs((r[l] ?? 1200) - PUB[l]), 0) / LAB.length;
const maxe = (r) => Math.max(...LAB.map((l) => Math.abs((r[l] ?? 1200) - PUB[l])));

let best = { mae: 1e9 };
for (const mode of ["global", "per"]) {
  for (let n1 = 0; n1 <= 20; n1++) {
    for (let k1 = 8; k1 <= 64; k1++) {
      for (let k2 = 8; k2 <= 48; k2++) {
        for (const div of [400, 480]) {
          const r = run({ mode, k1, k2, n1, div });
          const v = mae(r);
          if (v < best.mae) best = { mode, k1, k2, n1, div, mae: v, max: maxe(r) };
        }
      }
    }
  }
}
console.log("best fit:", JSON.stringify(best));
const r = run(best);
console.log("\nlabel pub      calc      diff");
for (const l of LAB) console.log(`${l}  ${PUB[l].toFixed(3)}  ${(r[l] ?? 1200).toFixed(3)}  ${((r[l] ?? 1200) - PUB[l]).toFixed(3)}`);

// 已知实现的变体再做定点检查：K=M/n 衰减 或 32*32/(32+n)
console.log("\n=== 函数式 K 扫描 (K = a/(1+n/b))");
let b2 = { mae: 1e9 };
for (const mode of ["global", "per"]) for (let a = 20; a <= 60; a += 1) for (let bb = 2; bb <= 60; bb += 1) {
  const r = {}, played = {};
  const g = (x) => (r[x] = r[x] ?? 1200);
  const p = (x) => (played[x] = played[x] ?? 0);
  M.forEach((m, i) => {
    const na = mode === "per" ? p(m.a) : i, nb = mode === "per" ? p(m.b) : i;
    const ka = a / (1 + na / bb), kb = a / (1 + nb / bb);
    const ra = g(m.a), rb = g(m.b);
    const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
    const sa = m.winner === m.a ? 1 : 0;
    r[m.a] = ra + ka * (sa - ea); r[m.b] = rb + kb * ((1 - sa) - (1 - ea));
    played[m.a]++; played[m.b]++;
  });
  const v = mae(r);
  if (v < b2.mae) b2 = { mode, a, b: bb, mae: v, max: maxe(r) };
}
console.log("best:", JSON.stringify(b2));
