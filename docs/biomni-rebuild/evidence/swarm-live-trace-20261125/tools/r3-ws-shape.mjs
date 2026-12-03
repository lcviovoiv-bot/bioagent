import fs from "node:fs";
const D = "E:/tmp/biomni-swarm-20261125/artifacts/ws-r3";
const files = [
  "BRIEF_generation.md", "children_generation.json", "BRIEF_review.md", "children_review.json",
  "hypotheses/tumor_genetics.json", "reviews/reviewer_a.json",
  "hypotheses/evolved_round1.json", "hypotheses_all_labeled.json", "hypotheses_extras.json",
  "tournament_matches.json",
];
const shape = (v, depth = 0) => {
  if (Array.isArray(v)) return `array[${v.length}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).join(",")}}`;
  if (typeof v === "string") return `str(${v.length})`;
  return String(v);
};
for (const f of files) {
  const p = D + "/" + f;
  if (!fs.existsSync(p)) { console.log(`MISSING ${f}`); continue; }
  const raw = fs.readFileSync(p, "utf8");
  console.log(`\n########## ${f}  ${raw.length} chars`);
  if (f.endsWith(".md")) { console.log(raw.slice(0, 900)); continue; }
  let j;
  try { j = JSON.parse(raw); } catch (e) { console.log("NOT JSON:", raw.slice(0, 300)); continue; }
  if (Array.isArray(j)) {
    console.log("root: array", j.length, "| item0:", shape(j[0], 1));
    if (j[0] && typeof j[0] === "object") for (const [k, v] of Object.entries(j[0])) console.log(`   .${k}: ${shape(v)} = ${JSON.stringify(v).slice(0, 160)}`);
  } else {
    console.log("root:", shape(j));
    for (const [k, v] of Object.entries(j)) console.log(`  .${k}: ${shape(v)} = ${JSON.stringify(v).slice(0, 200)}`);
  }
}
