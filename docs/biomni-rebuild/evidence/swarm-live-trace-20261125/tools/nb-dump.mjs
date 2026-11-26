import fs from "node:fs";
const nb = JSON.parse(fs.readFileSync("E:/tmp/biomni-swarm-20261125/artifacts/r3-worker-0.ipynb", "utf8"));
const cells = nb.cells || [];
console.log("cells:", cells.length);
let py = "";
cells.forEach((c, i) => {
  const src = Array.isArray(c.source) ? c.source.join("") : c.source || "";
  py += `\n\n# ===== cell ${i} (${c.cell_type}) =====\n` + src;
});
fs.writeFileSync("E:/tmp/biomni-swarm-20261125/artifacts/r3-worker-0.py", py);
console.log("py chars:", py.length);
const lines = py.split("\n");
const hits = [];
lines.forEach((l, i) => {
  if (/elo|K\s*=\s*3|K\s*=\s*1|expected_score|1200|update_elo|match/i.test(l)) hits.push([i + 1, l.trim()]);
});
console.log("candidate lines:", hits.length);
for (const [n, l] of hits.slice(0, 60)) console.log(String(n).padStart(5), l.slice(0, 200));
