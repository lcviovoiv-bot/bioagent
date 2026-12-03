import fs from "node:fs";
const D = "E:/tmp/biomni-swarm-20261125/artifacts/ws-r3";
const M = JSON.parse(fs.readFileSync(D + "/tournament_matches.json", "utf8"));
const S180 = { H21: 1368, H11: 1335, H12: 1290, H16: 1265, H15: 1258, E06: 1255, H23: 1245, E08: 1240, H05: 1227, E01: 1215, H04: 1215, H24: 1211, H03: 1209, H01: 1201, E05: 1197, H13: 1193 };

function sim(ms, opts) {
  const { k1 = 32, k2 = 16, n1 = 5, resetAt = [], forcedK = {} } = opts;
  const r = {}, played = {};
  const g = (x) => (r[x] = r[x] ?? 1200);
  const p = (x) => (played[x] = played[x] ?? 0);
  ms.forEach((m, i) => {
    if (resetAt.includes(i)) for (const k of Object.keys(played)) played[k] = 0;
    const k = forcedK[i] ?? null;
    const ka = k ?? (p(m.a) < n1 ? k1 : k2), kb = k ?? (p(m.b) < n1 ? k1 : k2);
    const ra = g(m.a), rb = g(m.b);
    const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
    const sa = m.winner === m.a ? 1 : 0;
    r[m.a] = ra + ka * (sa - ea);
    r[m.b] = rb + kb * ((1 - sa) - (1 - ea));
    played[m.a]++; played[m.b]++;
  });
  return r;
}
const report = (name, r) => {
  const diffs = Object.entries(S180).map(([l, v]) => [l, (r[l] ?? 1200) - v]);
  const bad = diffs.filter(([, d]) => Math.abs(d) > 1.5);
  console.log(`${name.padEnd(30)} mismatches=${String(bad.length).padStart(2)}  ${bad.slice(0, 5).map(([l, d]) => `${l}${d > 0 ? "+" : ""}${d.toFixed(1)}`).join(" ")}`);
};

report("baseline per/n1=5", sim(M, {}));
report("reset@120", sim(M, { resetAt: [120] }));
report("reset@120 + k1=32 n1=5", sim(M, { resetAt: [120], n1: 5 }));
report("k2=24 after 120", sim(M, { forcedK: Object.fromEntries(M.map((_, i) => [i, i < 5 ? 32 : i >= 120 ? 24 : 16])) }));
report("k2=32 after 120", sim(M, { forcedK: Object.fromEntries(M.map((_, i) => [i, i < 5 ? 32 : i >= 120 ? 32 : 16])) }));
report("all 32", sim(M, { forcedK: Object.fromEntries(M.map((_, i) => [i, 32])) }));
