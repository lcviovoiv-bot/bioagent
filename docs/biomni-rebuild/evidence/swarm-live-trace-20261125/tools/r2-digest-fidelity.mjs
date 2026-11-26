// Check every score asserted in the five round briefs against the result.json ledger.
// Usage: node tools/r2-digest-fidelity.mjs
import fs from "node:fs";

const B = "data/ws-r2/replay-share_643d7f678f054848b66a3df33c839ab7/cyp_swarm";
const rd = (p) => JSON.parse(fs.readFileSync(`${B}/${p}`, "utf8"));

// [claimed (4dp), path, label]
const claims = [
  ["0.7838", "round0_baseline/result.json", "round0 baseline"],
  ["0.7425", "round1/01-chemprop-multitask/result.json", "R1 winner"],
  ["0.7595", "round1/08-fingerprint-stack-ensemble/result.json", "R1-08"],
  ["0.7635", "round1/10-3d-conformer-features/result.json", "R1-10"],
  ["0.7853", "round1/02-chemprop-desc-hybrid/result.json", "R1-02"],
  ["0.7888", "round1/05-public-data-mixing/result.json", "R1-05"],
  ["0.8123", "round1/06-multifidelity-singleconc/result.json", "R1-06"],
  ["0.8320", "round1/03-molformer-finetune/result.json", "R1-03"],
  ["0.9209", "round1/04-ssl-graph-pretrain/result.json", "R1-04"],
  ["0.7243", "round2/06-top3-oof-fusion/result.json", "R2 winner"],
  ["0.7421", "round2/07-dmpnn-evidential/result.json", "R2-07"],
  ["0.7426", "round2/01-dmpnn-deep-ensemble/result.json", "R2-01"],
  ["0.7214", "round3/04-chemberta-mtr-fusion-member/result.json", "R3 winner"],
  ["0.7221", "round3/08-huber-dmpnn/result.json", "R3-08"],
  ["0.7236", "round3/01-expanded-fusion-pool/result.json", "R3-01"],
  ["0.7237", "round3/02-greedy-ensemble-selection/result.json", "R3-02"],
  ["0.7243", "round3/09-meta-feature-stacking/result.json", "R3-09"],
  ["0.7537", "round3/10-bootstrap-bagged-fusion/result.json", "R3-10"],
  ["0.7535", "round3/05-pseudo-label-consensus/result.json", "R3-05"],
  ["0.7060", "round4/04-kpgt-graph-pretrain/result.json", "R4 winner"],
  ["0.7195", "round4/01-union-fusion-5member/result.json", "R4-01"],
  ["0.7200", "round4/03-molformer-retry-meanpool/result.json", "R4-03"],
  ["0.7204", "round4/07-chemprop-arch-variants/result.json", "R4-07"],
  ["0.7209", "round4/02-chemberta-seed-ensemble/result.json", "R4-02"],
  ["0.7710", "round4/06-rank-average-fusion/result.json", "R4-06"],
  ["0.7514", "round4/09-potent-weighted-fusion/result.json", "R4-09"],
  ["0.7852", "round4/08-noise-pruned-retrain/result.json", "R4-08"],
];

let pass = 0;
let fail = 0;
for (const [want, p, label] of claims) {
  const got = rmse(rd(p)).toFixed(4);
  const ok = got === want;
  ok ? pass++ : fail++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label.padEnd(18)} brief=${want}  ledger=${got}  (${p})`);
}

function rmse(j) {
  return j.macro_rmse;
}

// the one number that only exists in prose
const hetero = rd("round1/09-heteroscedastic-noise-aware/result.json");
const numeric = [];
(function walk(o) {
  if (typeof o === "number") numeric.push(o);
  else if (o && typeof o === "object") for (const k of Object.keys(o)) walk(o[k]);
})(hetero);
const inField = numeric.some((v) => Math.abs(v - 1.273) < 0.0005);
const inProse = /1\.273/.test(hetero.methods || "");
const ok = !inField && inProse && hetero.macro_rmse.toFixed(4) === "0.9171";
ok ? pass++ : fail++;
console.log(
  `${ok ? "PASS" : "FAIL"}  1.273 provenance  numeric-field=${inField}  in-methods-prose=${inProse}  ledger macro_rmse=${hetero.macro_rmse.toFixed(4)}`,
);

// standalone members quoted in the briefs
const kpgt = rd("round4/04-kpgt-graph-pretrain/result.json").base_model_val_macro_rmse;
const ok2 = kpgt.kpgt.toFixed(4) === "0.7300" && kpgt.chemberta.toFixed(4) === "0.8524";
ok2 ? pass++ : fail++;
console.log(`${ok2 ? "PASS" : "FAIL"}  standalone members  kpgt=${kpgt.kpgt.toFixed(4)} chemberta=${kpgt.chemberta.toFixed(4)}`);

// completion: 50 result.json on disk, 50 started entries
const started = [1, 2, 3, 4, 5].reduce((n, r) => n + Object.keys(JSON.parse(fs.readFileSync(`${B}/round${r}/children_started.json`, "utf8"))).length, 0);
const results = [1, 2, 3, 4, 5].reduce((n, r) => {
  const dir = fs.readdirSync(`${B}/round${r}`, { withFileTypes: true }).filter((d) => d.isDirectory());
  return n + dir.filter((d) => fs.existsSync(`${B}/round${r}/${d.name}/result.json`)).length;
}, 0);
const ok3 = started === 50 && results === 50;
ok3 ? pass++ : fail++;
console.log(`${ok3 ? "PASS" : "FAIL"}  members started=${started} with-result.json=${results}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
