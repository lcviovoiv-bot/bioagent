// Infer the empirical K of every individual match from the 11 notebook snapshots.
// For each player and each 12-match window we know the observed Elo delta; with the
// replay's expected score p we can solve K = delta / (s - p).
import fs from "node:fs";

const nb = JSON.parse(fs.readFileSync("data/ws-r3-notebook/worker-0.ipynb", "utf8"));
const matches = JSON.parse(fs.readFileSync("data/ws-r3/tournament_matches.json", "utf8"));

function cellOut(i) {
  const c = nb.cells[i];
  return ((c && c.outputs) || [])
    .map((o) => (o.text ? o.text.join("") : o.data && o.data["text/plain"] ? o.data["text/plain"].join("") : ""))
    .join("\n");
}
function tableOf(i) {
  const txt = cellOut(i);
  const line = (txt.match(/H\d\d:\d{4}(\s*\|\s*[HE]\d\d:\d{4})*/) || [])[0] || "";
  const out = {};
  for (const part of line.split("|")) {
    const m = part.trim().match(/^([HE]\d\d):(\d+)$/);
    if (m) out[m[1]] = Number(m[2]);
  }
  return out;
}

const snaps = [];
for (let i = 12; i <= 21; i++) snaps.push({ after: (i - 11) * 12, table: tableOf(i) });
const finTxt = cellOut(50);
const finTable = {};
for (const m of finTxt.matchAll(/\((\d+), '([HE]\d\d)', (\d+)\)/g)) finTable[m[2]] = Number(m[1]);
snaps.push({ after: 180, table: finTable });

// replay for expected scores with the provisional rule (exact through t=60)
const DIV = 400;
function replayExpected() {
  const elo = {};
  const played = {};
  const g = (l) => (elo[l] === undefined ? 1200 : elo[l]);
  const per = [];
  matches.forEach((x, i) => {
    const ra = g(x.a);
    const rb = g(x.b);
    const pa = 1 / (1 + Math.pow(10, (rb - ra) / DIV));
    const sa = x.winner === x.a ? 1 : 0;
    per.push({ i: i + 1, a: x.a, b: x.b, winner: x.winner, ra, rb, pa, sa });
    const k = (played[x.a] || 0) < 5 ? 32 : 16;
    const kb = (played[x.b] || 0) < 5 ? 32 : 16;
    elo[x.a] = ra + k * (sa - pa);
    elo[x.b] = rb + kb * (1 - sa - (1 - pa));
    played[x.a] = (played[x.a] || 0) + 1;
    played[x.b] = (played[x.b] || 0) + 1;
  });
  return per;
}
const per = replayExpected();

// observed deltas per window
const rows = [];
for (let s = 1; s < snaps.length; s++) {
  const lo = snaps[s - 1].after;
  const hi = snaps[s].after;
  for (const [label, val] of Object.entries(snaps[s].table)) {
    const before = snaps[s - 1].table[label];
    if (before === undefined || before === null) continue;
    const delta = val - before;
    // find this player's matches inside (lo, hi]
    const inWin = per.filter((m) => m.i > lo && m.i <= hi && (m.a === label || m.b === label));
    if (inWin.length !== 1) {
      if (inWin.length) rows.push({ label, lo, hi, n: inWin.length, k: null, delta, note: "multi" });
      continue;
    }
    const m = inWin[0];
    const sVal = m.winner === label ? 1 : 0;
    const p = label === m.a ? m.pa : 1 - m.pa;
    const denom = sVal - p;
    rows.push({ label, lo, hi, idx: m.i, n: lo / 12, k: denom === 0 ? null : delta / denom, delta, s: sVal, p });
  }
}

// per-player cumulative match index
const playedCount = {};
const order = {};
for (const m of per) {
  for (const l of [m.a, m.b]) {
    playedCount[l] = (playedCount[l] || 0) + 1;
    order[m.i + ":" + l] = playedCount[l];
  }
}

const withK = rows.filter((r) => r.k !== null && Number.isFinite(r.k));
withK.sort((a, b) => (order[a.idx + ":" + a.label] || 0) - (order[b.idx + ":" + b.label] || 0));
console.log("implied K by the player's own match ordinal (first 8 ordinals):");
const buckets = {};
for (const r of withK) {
  const n = order[r.idx + ":" + r.label];
  if (n > 8) continue;
  (buckets[n] = buckets[n] || []).push(r.k);
}
for (const n of Object.keys(buckets).sort((a, b) => a - b)) {
  const arr = buckets[n];
  const mean = arr.reduce((s, x) => s + x, 0) / arr.length;
  console.log(
    `  n=${n}: count ${String(arr.length).padStart(2)}  meanK ${mean.toFixed(1).padStart(6)}  range ${Math.min(...arr).toFixed(1)}..${Math.max(...arr).toFixed(1)}`,
  );
}
const offenders = withK.filter((r) => {
  const n = order[r.idx + ":" + r.label];
  return Math.abs(r.k - (n <= 5 ? 32 : 16)) > 4;
});
console.log(`\nmatches whose implied K is >4 away from the 32/16 rule: ${offenders.length}`);
for (const r of offenders.slice(0, 25)) {
  console.log(
    `  #${String(r.idx).padStart(3)} ${r.label} n=${order[r.idx + ":" + r.label]} ${r.s ? "W" : "L"} p=${r.p.toFixed(3)} delta=${r.delta} impliedK=${r.k.toFixed(1)}`,
  );
}
