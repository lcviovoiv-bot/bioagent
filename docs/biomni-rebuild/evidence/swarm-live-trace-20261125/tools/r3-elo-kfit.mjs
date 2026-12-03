// Reverse-engineer the Elo K schedule from the orchestrator notebook's own snapshots.
//
// Evidence chain:
//   1. tournament_matches.json = 180 matches in play order, fields {a,b,winner,rationale}.
//      The orchestrator's earlier export had 13 fields incl. elo_a_before/elo_a_after
//      (notebook cell 12 prints those keys); the public export dropped them.
//   2. worker-0.ipynb cells 12..21 print the top-25 Elo after every 12 matches
//      (t=12,24,...,120) and cell 50 prints the full 33-row table after 180.
//      => 11 independent checkpoints to constrain (K_early, K_late, K_switch_at, div).
//
// Fit: Elo update per match = K * (outcome - expected), expected = 1/(1+10^((Rb-Ra)/div)).
// K is per-player: K_early while the player has played < switch_at matches, K_late after.
import fs from "node:fs";
import path from "node:path";

const DIR = process.argv[2] || "data";
const matches = JSON.parse(fs.readFileSync(path.join(DIR, "ws-r3/tournament_matches.json"), "utf8"));
const nb = JSON.parse(fs.readFileSync(path.join(DIR, "ws-r3-notebook/worker-0.ipynb"), "utf8"));

function cellOut(i) {
  const c = nb.cells[i];
  return ((c && c.outputs) || [])
    .map((o) => (o.text ? o.text.join("") : o.data && o.data["text/plain"] ? o.data["text/plain"].join("") : ""))
    .join("\n");
}

// snapshots: after every 12 matches (cells 12..21) + final (cell 50)
const snaps = [];
for (let i = 12; i <= 21; i++) {
  const txt = cellOut(i);
  const line = (txt.match(/H\d\d:\d{4}(\s*\|\s*[HE]\d\d:\d{4})*/) || [])[0];
  if (!line) continue;
  const table = {};
  for (const part of line.split("|")) {
    const m = part.trim().match(/^([HE]\d\d):(\d+)$/);
    if (m) table[m[1]] = Number(m[2]);
  }
  snaps.push({ after: (i - 11) * 12, table });
}
// final full table from cell 50: "[(1368, 'H21', 18), ...]"
const fin = cellOut(50);
const finRows = [...fin.matchAll(/\((\d+), '([HE]\d\d)', (\d+)\)/g)].map((m) => ({
  elo: Number(m[1]),
  label: m[2],
  played: Number(m[3]),
}));
if (finRows.length) {
  const table = {};
  for (const r of finRows) table[r.label] = r.elo;
  snaps.push({ after: 180, table, played: Object.fromEntries(finRows.map((r) => [r.label, r.played])) });
}

function replay({ kEarly = 32, kLate = 16, switchAt = 5, div = 400, initial = 1200, limit = matches.length } = {}) {
  const elo = Object.create(null);
  const played = Object.create(null);
  const get = (l) => (elo[l] === undefined ? initial : elo[l]);
  const seq = [];
  for (const m of matches.slice(0, limit)) {
    const a = m.a;
    const b = m.b;
    const ra = get(a);
    const rb = get(b);
    const pa = 1 / (1 + Math.pow(10, (rb - ra) / div));
    const sa = m.winner === a ? 1 : 0;
    const ka = (played[a] || 0) < switchAt ? kEarly : kLate;
    const kb = (played[b] || 0) < switchAt ? kEarly : kLate;
    elo[a] = ra + ka * (sa - pa);
    elo[b] = rb + kb * (1 - sa - (1 - pa));
    played[a] = (played[a] || 0) + 1;
    played[b] = (played[b] || 0) + 1;
    seq.push({ a, b, ka, kb, ra, rb, after_a: elo[a], after_b: elo[b] });
  }
  return { elo, played, seq };
}

function scoreAt(cfg, after) {
  const { elo } = replay({ ...cfg, limit: after });
  const snap = snaps.find((s) => s.after === after);
  if (!snap) return null;
  const rows = Object.entries(snap.table).map(([label, want]) => ({
    label,
    want,
    got: Math.round(elo[label] === undefined ? 1200 : elo[label]),
  }));
  const exact = rows.filter((r) => r.got === r.want).length;
  const maxErr = Math.max(...rows.map((r) => Math.abs(r.got - r.want)));
  const meanErr = rows.reduce((s, r) => s + Math.abs(r.got - r.want), 0) / rows.length;
  return { after, n: rows.length, exact, maxErr, meanErr, rows };
}

const base = { kEarly: 32, kLate: 16, switchAt: 5, div: 400 };
console.log("== replay with K=32 for a player's first 5 matches, then K=16, div=400 ==");
let allExact = 0;
let allRows = 0;
for (const s of snaps) {
  const r = scoreAt(base, s.after);
  if (!r) continue;
  allExact += r.exact;
  allRows += r.n;
  console.log(
    `  t=${String(r.after).padStart(3)}  exact ${String(r.exact).padStart(2)}/${r.n}  maxErr ${r.maxErr.toFixed(0)}  meanErr ${r.meanErr.toFixed(2)}`,
  );
}
console.log(`  TOTAL exact ${allExact}/${allRows}`);

const final = scoreAt(base, 180);
if (final) {
  const bad = final.rows.filter((r) => r.got !== r.want);
  console.log(`\n== final (t=180) mismatches: ${bad.length}/${final.rows.length}`);
  for (const b of bad.slice(0, 12)) console.log(`   ${b.label}: want ${b.want} got ${b.got} (d=${b.got - b.want})`);
  const pl = snaps.find((s) => s.after === 180).played;
  const { played } = replay(base);
  const plBad = Object.keys(pl).filter((l) => pl[l] !== played[l]);
  console.log(`   matches_played mismatches: ${plBad.length}${plBad.length ? " -> " + plBad.slice(0, 8).join(",") : ""}`);
}

// identifiability: sweep the four parameters one at a time
console.log("\n== one-at-a-time sensitivity (exact cells over all snapshots) ==");
function totalExact(cfg) {
  let e = 0;
  let n = 0;
  for (const s of snaps) {
    const r = scoreAt(cfg, s.after);
    if (r) {
      e += r.exact;
      n += r.n;
    }
  }
  return `${e}/${n}`;
}
for (const k of [16, 20, 24, 28, 32, 36, 40]) console.log(`  kEarly=${String(k).padStart(2)} -> ${totalExact({ ...base, kEarly: k })}`);
for (const k of [8, 12, 16, 20, 24, 32]) console.log(`  kLate =${String(k).padStart(2)} -> ${totalExact({ ...base, kLate: k })}`);
for (const s of [3, 4, 5, 6, 7, 8]) console.log(`  switchAt=${s} -> ${totalExact({ ...base, switchAt: s })}`);
for (const d of [200, 300, 400, 500, 800]) console.log(`  div=${String(d).padStart(3)} -> ${totalExact({ ...base, div: d })}`);
