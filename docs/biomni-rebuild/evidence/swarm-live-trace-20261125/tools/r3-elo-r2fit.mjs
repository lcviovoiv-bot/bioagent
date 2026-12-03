import fs from "node:fs";
const D = "E:/tmp/biomni-swarm-20261125/artifacts/ws-r3";
const M = JSON.parse(fs.readFileSync(D + "/tournament_matches.json", "utf8"));
const S180 = { H21: 1368, H11: 1335, H12: 1290, H16: 1265, H15: 1258, E06: 1255, H23: 1245, E08: 1240, H05: 1227, E01: 1215, H04: 1215, H24: 1211, H03: 1209, H01: 1201, E05: 1197, H13: 1193, H02: 1183, H17: 1182, H20: 1178, H22: 1175, E02: 1171, H06: 1171, H09: 1169, H08: 1168, H10: 1159 };

function simR2(kr2, k1 = 32, k2 = 16, n1 = 5) {
  const r = {}, played = {};
  const g = (x) => (r[x] = r[x] ?? 1200);
  const p = (x) => (played[x] = played[x] ?? 0);
  M.forEach((m, i) => {
    const K = i >= 120 ? kr2 : (p(m.a) < n1 ? k1 : k2);
    const ra = g(m.a), rb = g(m.b);
    const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
    const sa = m.winner === m.a ? 1 : 0;
    r[m.a] = ra + K * (sa - ea);
    r[m.b] = rb + K * ((1 - sa) - (1 - ea));
    played[m.a]++; played[m.b]++;
  });
  return r;
}
let best = { mae: 1e9 };
for (let k = 8; k <= 40; k += 0.5) {
  const r = simR2(k);
  const mae = Object.entries(S180).reduce((a, [l, v]) => a + Math.abs((r[l] ?? 1200) - v), 0) / Object.keys(S180).length;
  if (mae < best.mae) best = { k, mae };
}
console.log("best constant K for last 60:", JSON.stringify(best));
const r = simR2(best.k);
console.log("\nlabel pub calc diff");
for (const [l, v] of Object.entries(S180)) console.log(`${l} ${String(v).padStart(4)} ${(r[l] ?? 1200).toFixed(1).padStart(7)} ${((r[l] ?? 1200) - v).toFixed(1)}`);
