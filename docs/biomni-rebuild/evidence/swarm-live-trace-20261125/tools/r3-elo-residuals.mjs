// Dump per-snapshot Elo mismatches so the residual pattern is visible.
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
function replay(limit, { kE = 32, kL = 16, sw = 5, div = 400 } = {}) {
  const elo = {};
  const played = {};
  const g = (l) => (elo[l] === undefined ? 1200 : elo[l]);
  for (const x of matches.slice(0, limit)) {
    const ra = g(x.a);
    const rb = g(x.b);
    const pa = 1 / (1 + Math.pow(10, (rb - ra) / div));
    const sa = x.winner === x.a ? 1 : 0;
    const ka = (played[x.a] || 0) < sw ? kE : kL;
    const kb = (played[x.b] || 0) < sw ? kE : kL;
    elo[x.a] = ra + ka * (sa - pa);
    elo[x.b] = rb + kb * (1 - sa - (1 - pa));
    played[x.a] = (played[x.a] || 0) + 1;
    played[x.b] = (played[x.b] || 0) + 1;
  }
  return { elo, played };
}

for (let i = 12; i <= 21; i++) {
  const t = tableOf(i);
  const after = (i - 11) * 12;
  const { elo, played } = replay(after);
  const bad = Object.entries(t).filter(([l, w]) => Math.round(elo[l] ?? 1200) !== w);
  if (bad.length) {
    console.log(
      `t=${after}: ` + bad.map(([l, w]) => `${l} want${w} got${Math.round(elo[l] ?? 1200)} (n=${played[l] || 0})`).join("  "),
    );
  } else console.log(`t=${after}: clean`);
}

// final
const fin = cellOut(50);
const finRows = [...fin.matchAll(/\((\d+), '([HE]\d\d)', (\d+)\)/g)].map((m) => ({
  elo: Number(m[1]),
  label: m[2],
  played: Number(m[3]),
}));
const { elo } = replay(180);
console.log("\nfinal residuals (want - got):");
console.log(
  finRows
    .map((r) => ({ ...r, got: Math.round(elo[r.label] ?? 1200), d: r.elo - Math.round(elo[r.label] ?? 1200) }))
    .sort((a, b) => a.d - b.d)
    .map((r) => `${r.label}(n=${r.played}):${r.d >= 0 ? "+" : ""}${r.d}`)
    .join("  "),
);
