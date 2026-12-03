import fs from "node:fs";

const W = "E:/tmp/biomni-swarm-20261125/workspace";
const A = "E:/tmp/biomni-swarm-20261125/api";
const r1ws = JSON.parse(fs.readFileSync(`${W}/r1.json`, "utf8"));
const r2ws = JSON.parse(fs.readFileSync(`${W}/r2.json`, "utf8"));
const tree = JSON.parse(fs.readFileSync(`${A}/r1_swarm_tree.json`, "utf8"));

console.log("=== r1 树 depth2 的 parent 分布 ===");
const byId = new Map(tree.nodes.map((n) => [n.session_id, n]));
const depth = (id, seen = new Set()) => {
  const n = byId.get(id);
  if (!n || !byId.has(n.parent_session_id)) return 0;
  if (seen.has(id)) return 0;
  seen.add(id);
  return 1 + depth(n.parent_session_id, seen);
};
const d2 = tree.nodes.filter((n) => depth(n.session_id) === 2);
console.log("  depth2 节点数:", d2.length);
const parentCount = {};
d2.forEach((n) => (parentCount[n.parent_session_id] = (parentCount[n.parent_session_id] || 0) + 1));
const dist = {};
Object.values(parentCount).forEach((c) => (dist[c] = (dist[c] || 0) + 1));
console.log("  每个父节点下 depth2 子节点数分布:", JSON.stringify(dist));

console.log("\n=== 抽样：某疾病的 depth2 子节点名 ===");
const sampleParent = Object.keys(parentCount)[0];
console.log("  父:", byId.get(sampleParent)?.task_name);
d2.filter((n) => n.parent_session_id === sampleParent).forEach((n) => console.log(`    - ${n.task_name} (todos ${n.todos_done}/${n.todos_total}, ${n.session_status})`));

console.log("\n=== depth2 名字模式分布 ===");
const pat = {};
d2.forEach((n) => {
  const t = n.task_name.replace(/^[^:]+:\s*/, "");
  const key = /aspect|section/i.test(n.task_name) ? "aspect-like" : "other";
  pat[key] = (pat[key] || 0) + 1;
});
console.log(" ", JSON.stringify(pat));
console.log("  样本 10 个名字:");
d2.slice(0, 10).forEach((n) => console.log(`    ${n.task_name}`));

console.log("\n=== 9 个 section 命名 vs aspect 命名 ===");
const secNames = new Set();
r1ws.filter((f) => f.path.includes("/sections/")).forEach((f) => secNames.add(f.path.split("/").pop().replace(".md", "")));
console.log("  sections 文件名:", [...secNames].sort().join(", "));

console.log("\n=== r2 目录树 ===");
const seg2 = {};
for (const f of r2ws) {
  const parts = f.path.split("/");
  const key = parts.slice(0, 3).join("/");
  seg2[key] = (seg2[key] || 0) + 1;
}
const keys = Object.keys(seg2).sort();
console.log("  前 25 个 3 级前缀:");
keys.slice(0, 25).forEach((k) => console.log(`    ${String(seg2[k]).padStart(4)} ${k}`));
console.log(`  共 ${keys.length} 个 3 级前缀`);
