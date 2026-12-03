import fs from "node:fs";
const D = "E:/tmp/biomni-swarm-20261125/artifacts/ws-r3";
const M = JSON.parse(fs.readFileSync(D + "/tournament_matches.json", "utf8"));

// notebook 里逐轮输出（12 场一步，到 120；最后一格 180）
const SNAP = {
  12: { H03: 1216, H05: 1216, H09: 1216, H11: 1216, H12: 1216, H13: 1216, H15: 1216, H16: 1216, H17: 1216, H20: 1216, H21: 1216, H24: 1216, H23: 1200, H01: 1184, H02: 1184, H04: 1184 },
  24: { H09: 1232, H11: 1232, H12: 1232, H13: 1232, H16: 1232, H21: 1232, H23: 1215, H01: 1200 },
  36: { H11: 1248, H16: 1248, H21: 1248, H23: 1231, H03: 1216, H09: 1216 },
  120: { H21: 1313, H11: 1277, H16: 1262, H12: 1249, H15: 1240, H05: 1225, H24: 1216, H23: 1216, H01: 1211, H03: 1209, H04: 1208, H09: 1203, H13: 1200, H02: 1192 },
  180: { H21: 1368, H11: 1335, H12: 1290, H16: 1265, H15: 1258, E06: 1255, H23: 1245, E08: 1240, H05: 1227, E01: 1215, H04: 1215, H24: 1211, H03: 1209, H01: 1201, E05: 1197, H13: 1193 },
};

function sim(ms, { k1 = 32, k2 = 16, n1 = 5, mode = "per", div = 400 } = {}) {
  const r = {}, played = {};
  const g = (x) => (r[x] = r[x] ?? 1200);
  const p = (x) => (played[x] = played[x] ?? 0);
  ms.forEach((m, i) => {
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

for (const mode of ["per", "global"]) {
  for (const n1 of [5, 60]) {
    let bad = 0, worst = { d: 0 };
    const rows = [];
    for (const [n, snap] of Object.entries(SNAP)) {
      const r = sim(M.slice(0, +n), { mode, n1 });
      for (const [l, v] of Object.entries(snap)) {
        const d = Math.abs((r[l] ?? 1200) - v);
        if (d > 1.01) { bad++; if (d > worst.d) worst = { d, l, n, exp: v, got: r[l] }; }
        if (+n === 120 || +n === 180) rows.push([n, l, v, +(r[l] ?? 1200).toFixed(1)]);
      }
    }
    console.log(`mode=${mode} n1=${n1}: mismatches=${bad} worst=${JSON.stringify(worst)}`);
  }
}

const r120 = sim(M.slice(0, 120));
console.log("\n120 场逐条 (label pub calc):");
for (const [l, v] of Object.entries(SNAP[120])) console.log(`  ${l} ${v} ${(r120[l] ?? 1200).toFixed(1)}`);
const r180 = sim(M);
console.log("\n180 场逐条:");
for (const [l, v] of Object.entries(SNAP[180])) console.log(`  ${l} ${v} ${(r180[l] ?? 1200).toFixed(1)}`);
