import fs from "node:fs";

const W = "E:/tmp/biomni-swarm-20261125/workspace";
const A = "E:/tmp/biomni-swarm-20261125/api";
const r1ws = JSON.parse(fs.readFileSync(`${W}/r1.json`, "utf8"));
const r2ws = JSON.parse(fs.readFileSync(`${W}/r2.json`, "utf8"));
const tree = JSON.parse(fs.readFileSync(`${A}/r1_swarm_tree.json`, "utf8"));

const byId = new Map(tree.nodes.map((n) => [n.session_id, n]));
const childrenOf = {};
for (const n of tree.nodes) {
  if (n.parent_session_id && byId.has(n.parent_session_id)) {
    (childrenOf[n.parent_session_id] = childrenOf[n.parent_session_id] || []).push(n);
  }
}

// 疾病层节点 = depth1
function depth(id, seen = new Set()) {
  const n = byId.get(id);
  if (!n || !byId.has(n.parent_session_id)) return 0;
  if (seen.has(id)) return 0;
  seen.add(id);
  return 1 + depth(n.parent_session_id, seen);
}
const diseaseNodes = tree.nodes.filter((n) => depth(n.session_id) === 1);
console.log("depth1 节点数(疾病层):", diseaseNodes.length);

const full9 = [];
const partial = [];
for (const d of diseaseNodes) {
  const kids = childrenOf[d.session_id] || [];
  const aspectKids = kids.filter((k) => depth(k.session_id) === 2);
  (aspectKids.length >= 9 ? full9 : partial).push({ name: d.task_name, n: aspectKids.length, id: d.session_id });
}
console.log(`凑齐 9 aspect 的疾病: ${full9.length}`);
console.log(`不足 9 的疾病: ${partial.length}`);

console.log("\n=== 凑齐 9 个的疾病（前 20）===");
full9.slice(0, 20).forEach((d) => console.log(`  ${d.name}`));

const partialHist = {};
partial.forEach((d) => (partialHist[d.n] = (partialHist[d.n] || 0) + 1));
console.log("\n不足 9 的分布:", JSON.stringify(partialHist));

// 每个疾病的 section 文件数与首末写入时刻
const dirStat = {};
for (const f of r1ws) {
  const seg = f.path.split("/");
  if (seg[0] !== "diseases" || seg.length < 4) continue;
  const key = seg.slice(0, 3).join("/");
  const s = (dirStat[key] = dirStat[key] || { sections: 0, files: 0, ts: [] });
  s.files++;
  if (seg[3] === "sections") s.sections++;
  s.ts.push(f.mtime);
}
const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

console.log("\n=== aspect agent 数 vs section 文件数（抽样 15 个疾病）===");
console.log("  aspectAgent | sectionFiles | 疾病");
let mismatch = 0;
for (const d of diseaseNodes.slice(0, 15)) {
  const sl = slug(d.name);
  const hit = Object.keys(dirStat).find((k) => k.endsWith("/" + sl) || k.includes(sl));
  const sec = hit ? dirStat[hit].sections : -1;
  const kids = (childrenOf[d.session_id] || []).filter((k) => depth(k.session_id) === 2).length;
  if (sec !== kids) mismatch++;
  console.log(`  ${String(kids).padStart(11)} | ${String(sec).padStart(12)} | ${d.name}`);
}

console.log("\n=== 全量统计：aspect agent 数 vs 实际 section 文件数 ===");
let eq = 0, lt = 0, gt = 0, unknown = 0;
const rows = [];
for (const d of diseaseNodes) {
  const sl = slug(d.name);
  const keys = Object.keys(dirStat);
  const hit = keys.find((k) => k.endsWith("/" + sl)) || keys.find((k) => k.includes(sl));
  const kids = (childrenOf[d.session_id] || []).filter((k) => depth(k.session_id) === 2).length;
  if (!hit) { unknown++; continue; }
  const sec = dirStat[hit].sections;
  rows.push({ name: d.name, kids, sec });
  if (sec === kids) eq++; else if (sec > kids) lt++; else gt++;
}
console.log(`  匹配 ${rows.length} 个疾病：相等 ${eq}，section 多于 agent ${lt}，section 少于 agent ${gt}，未匹配 ${unknown}`);
console.log("  section > agent 的样本:");
rows.filter((r) => r.sec > r.kids).slice(0, 8).forEach((r) => console.log(`    agent=${r.kids} section=${r.sec}  ${r.name}`));

console.log("\n=== r2 轮次重叠的具体文件 ===");
const pre = "replay-share_643d7f678f054848b66a3df33c839ab7/cyp_swarm/";
const r2r = {};
for (const f of r2ws) {
  const m = new RegExp(pre + "(round\\d)/").exec(f.path);
  if (!m) continue;
  (r2r[m[1]] = r2r[m[1]] || []).push(f);
}
for (const k of Object.keys(r2r).sort()) {
  const arr = r2r[k].sort((a, b) => a.mtime.localeCompare(b.mtime));
  console.log(`  ${k}: ${arr.length} files, ${arr[0].mtime.slice(0, 19)} -> ${arr[arr.length - 1].mtime.slice(0, 19)}`);
  console.log(`    first: ${arr[0].path.replace(pre, "")}`);
  console.log(`    last : ${arr[arr.length - 1].path.replace(pre, "")}`);
}
