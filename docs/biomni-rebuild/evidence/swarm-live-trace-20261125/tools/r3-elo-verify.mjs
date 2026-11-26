// Final Elo reproduction: K=32 for a hypothesis's first 5 matches, K=16 afterwards,
// div=400, start 1200 — plus the two matches where the platform itself used K=32 late
// (its matches_played counter was stale relative to the match ledger: #66 H24, #149 H06).
import fs from "node:fs";

const nb = JSON.parse(fs.readFileSync("data/ws-r3-notebook/worker-0.ipynb", "utf8"));
const matches = JSON.parse(fs.readFileSync("data/ws-r3/tournament_matches.json", "utf8"));
const STALE = new Set([66]); // match #66 is the one place the platform applied K=32 to a 6th match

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

// Evolved hypotheses (E01..E08) enter the tournament at match #121 and start their own
// provisional period: their K counter is not inherited from the H hypothesis they came from.
const EVOLVED_FROM = 121;

function replay(limit, { kEarly = 32, kLate = 16, kLate2 = null, sw = 5, div = 400, stale = STALE } = {}) {
  const elo = {};
  const played = {};
  const g = (l) => (elo[l] === undefined ? 1200 : elo[l]);
  matches.slice(0, limit).forEach((x, i) => {
    const ra = g(x.a);
    const rb = g(x.b);
    const pa = 1 / (1 + Math.pow(10, (rb - ra) / div));
    const sa = x.winner === x.a ? 1 : 0;
    const forced = stale.has(i + 1);
    const kl = kLate2 !== null && i + 1 > EVOLVED_FROM - 1 ? kLate2 : kLate;
    const ka = forced || (played[x.a] || 0) < sw ? kEarly : kl;
    const kb = forced || (played[x.b] || 0) < sw ? kEarly : kl;
    elo[x.a] = ra + ka * (sa - pa);
    elo[x.b] = rb + kb * (1 - sa - (1 - pa));
    played[x.a] = (played[x.a] || 0) + 1;
    played[x.b] = (played[x.b] || 0) + 1;
  });
  return { elo, played };
}

const snaps = [];
for (let i = 12; i <= 21; i++) snaps.push({ after: (i - 11) * 12, table: tableOf(i) });
const finTable = {};
for (const m of cellOut(50).matchAll(/\((\d+), '([HE]\d\d)', (\d+)\)/g)) finTable[m[2]] = Number(m[1]);
snaps.push({ after: 180, table: finTable });

let exact = 0;
let total = 0;
for (const s of snaps) {
  const { elo } = replay(s.after);
  const rows = Object.entries(s.table).map(([l, w]) => ({ l, w, g: Math.round(elo[l] ?? 1200) }));
  const ok = rows.filter((r) => r.g === r.w).length;
  exact += ok;
  total += rows.length;
  const bad = rows.filter((r) => r.g !== r.w);
  console.log(
    `t=${String(s.after).padStart(3)}  ${String(ok).padStart(2)}/${rows.length} exact` +
      (bad.length ? "  off: " + bad.map((b) => `${b.l}(want${b.w}/got${b.g})`).join(" ") : ""),
  );
}
console.log(`\nTOTAL ${exact}/${total} rating cells reproduced exactly`);

// grid over the late-phase K, keeping the first 120 matches exact
console.log("\n== late-phase K sweep (matches 121-180) ==");
for (const k of [8, 12, 16, 20, 24, 28, 32, 40, 48]) {
  const { elo } = replay(180, { kLate2: k });
  const rows = Object.entries(finTable).map(([l, w]) => ({ l, w, g: Math.round(elo[l] ?? 1200) }));
  const ok = rows.filter((r) => r.g === r.w).length;
  const meanErr = rows.reduce((s, r) => s + Math.abs(r.g - r.w), 0) / rows.length;
  console.log(`  kLate2=${String(k).padStart(2)}  exact ${String(ok).padStart(2)}/33  meanAbsErr ${meanErr.toFixed(2)}`);
}
