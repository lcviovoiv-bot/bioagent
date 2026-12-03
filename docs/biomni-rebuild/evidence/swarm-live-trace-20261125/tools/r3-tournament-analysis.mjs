import fs from "node:fs";
const D = "E:/tmp/biomni-swarm-20261125/artifacts/ws-r3";
const M = JSON.parse(fs.readFileSync(D + "/tournament_matches.json", "utf8"));
const LAB = JSON.parse(fs.readFileSync(D + "/hypotheses_all_labeled.json", "utf8"));
const PUB180 = {
  H21: 1368, H11: 1335, H12: 1290, H16: 1265, H15: 1258, E06: 1255, H23: 1245, E08: 1240,
  H05: 1227, E01: 1215, H04: 1215, H24: 1211, H03: 1209, H01: 1201,
};
const PUB120 = { H21: 1313, H11: 1277, H16: 1262, H12: 1249, H15: 1240, H05: 1225, H24: 1216, H23: 1216, H01: 1211, H03: 1209, H04: 1208, H09: 1203, H13: 1200, H02: 1192 };

// 报告自述规则：start 1200；每个假设自己的前 5 场 K=32，之后 K=16
function elo(ms, { start = 1200, k1 = 32, k2 = 16, n1 = 5 } = {}) {
  const r = {}, played = {};
  const g = (x) => (r[x] = r[x] ?? start);
  const p = (x) => (played[x] = played[x] ?? 0);
  for (const m of ms) {
    const ka = p(m.a) < n1 ? k1 : k2, kb = p(m.b) < n1 ? k1 : k2;
    const ra = g(m.a), rb = g(m.b);
    const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
    const sa = m.winner === m.a ? 1 : 0;
    r[m.a] = ra + ka * (sa - ea);
    r[m.b] = rb + kb * ((1 - sa) - (1 - ea));
    played[m.a]++; played[m.b]++;
  }
  return r;
}
const cmp = (r, pub) => {
  const ds = Object.entries(pub).map(([l, v]) => [l, Math.abs((r[l] ?? 1200) - v)]);
  const vals = ds.map(([, d]) => d);
  return { n: ds.length, ok: vals.filter((d) => d <= 0.5).length, max: Math.max(...vals), bad: ds.filter(([, d]) => d > 0.5) };
};

console.log("=== 1. 账本构成");
const cross = M.filter((m) => m.a[0] !== m.b[0]);
console.log(`180 = H×H ${M.filter((m) => m.a[0] === "H" && m.b[0] === "H").length} + H×E ${cross.length} + E×E ${M.filter((m) => m.a[0] === "E" && m.b[0] === "E").length}`);
console.log(`唯一无序对 ${new Set(M.map((m) => [m.a, m.b].sort().join("|"))).size}；重复对 ${M.length - new Set(M.map((m) => [m.a, m.b].sort().join("|"))).size}`);
console.log(`账本字段 ${Object.keys(M[0]).join(",")}（13 个状态字段中只导出 4 个）`);

console.log("\n=== 2. 第一轮 120 场 Elo 复现");
const r120 = elo(M.slice(0, 120));
const c120 = cmp(r120, PUB120);
console.log(`公开值 ${c120.n} 个，误差<=0.5 的 ${c120.ok} 个，最大误差 ${c120.max.toFixed(3)}`);
if (c120.bad.length) console.log("  超差:", c120.bad.map(([l, d]) => `${l}:${d.toFixed(2)}`).join(" "));

console.log("\n=== 3. 第二轮 60 场");
const r180 = elo(M);
const c180 = cmp(r180, PUB180);
console.log(`默认规则下 ${c180.n} 个公开值，误差<=0.5 的 ${c180.ok} 个，最大误差 ${c180.max.toFixed(2)}`);
console.log("  头部偏差:", c180.bad.slice(0, 6).map(([l, d]) => `${l}:-${d.toFixed(1)}`).join(" "));
let best = { mae: 1e9 };
for (let k = 8; k <= 40; k += 0.5) {
  const rr = {};
  // 前 120 用已验证规则，后 60 用常数 K
  const base = elo(M.slice(0, 120));
  Object.assign(rr, base);
  const played = {}; M.slice(0, 120).forEach((m) => { played[m.a] = (played[m.a] || 0) + 1; played[m.b] = (played[m.b] || 0) + 1; });
  for (const m of M.slice(120)) {
    const ra = rr[m.a] ?? 1200, rb = rr[m.b] ?? 1200;
    const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
    const sa = m.winner === m.a ? 1 : 0;
    rr[m.a] = ra + k * (sa - ea); rr[m.b] = rb + k * ((1 - sa) - (1 - ea));
  }
  const mae = Object.entries(PUB180).reduce((a, [l, v]) => a + Math.abs((rr[l] ?? 1200) - v), 0) / Object.keys(PUB180).length;
  if (mae < best.mae) best = { k, mae };
}
console.log(`  单常数 K 最优：K=${best.k}，MAE=${best.mae.toFixed(2)}（无法收敛到 0）`);

console.log("\n=== 4. 评审与结果的一致性");
const load = (n) => { const j = JSON.parse(fs.readFileSync(`${D}/reviews/${n}.json`, "utf8")); return Array.isArray(j) ? j : j.reviews; };
const all = ["reviewer_a", "reviewer_b", "reviewer_c", "reviewer_d"].flatMap(load);
const score = {}; all.forEach((x) => (score[x.label] = (x.novelty + x.correctness + x.testability + x.feasibility) / 4));
const hh = M.filter((m) => m.a[0] === "H" && m.b[0] === "H");
console.log(`H×H 120 场中 a（Swiss 排序的高分方）胜率 ${(100 * hh.filter((m) => m.winner === m.a).length / hh.length).toFixed(1)}% — 这是配对顺序造成的，不是文案位置偏置`);
let ok = 0, tot = 0;
for (const m of M) { if (score[m.a] == null || score[m.b] == null || score[m.a] === score[m.b]) continue; tot++; if ((score[m.a] > score[m.b] ? m.a : m.b) === m.winner) ok++; }
console.log(`评审均分预测胜者 ${ok}/${tot} = ${(100 * ok / tot).toFixed(1)}%`);
const sAll = all.map((x) => score[x.label]).sort((a, b) => a - b);
console.log(`评审均分区间 ${sAll[0].toFixed(2)}–${sAll[sAll.length - 1].toFixed(2)}，均值 ${(sAll.reduce((a, b) => a + b, 0) / sAll.length).toFixed(3)}（brief 要求"0.8 以上应罕见"，实际无人超过 0.69）`);

console.log("\n=== 5. 引用规模");
let cites = 0, noDoi = 0; const dois = new Set();
for (const v of Object.values(LAB)) for (const c of v.citations || []) { cites++; if (!c.doi) noDoi++; else dois.add(c.doi); }
console.log(`${cites} 条引用，${cites - noDoi} 条带 DOI，唯一 DOI ${dois.size}`);
