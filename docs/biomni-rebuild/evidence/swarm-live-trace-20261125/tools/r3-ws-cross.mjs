import fs from "node:fs";
const D = "E:/tmp/biomni-swarm-20261125/artifacts/ws-r3";
const M = JSON.parse(fs.readFileSync(D + "/tournament_matches.json", "utf8"));
const LAB = JSON.parse(fs.readFileSync(D + "/hypotheses_all_labeled.json", "utf8"));
const EXT = JSON.parse(fs.readFileSync(D + "/hypotheses_extras.json", "utf8"));

console.log("=== 账本顺序");
const first120 = M.slice(0, 120), last60 = M.slice(120);
console.log("前 120 全为 H×H:", first120.every((m) => m.a[0] === "H" && m.b[0] === "H"));
console.log("后 60 全含 E:", last60.every((m) => m.a[0] === "E" || m.b[0] === "E"));
console.log("后 60 中 E×E:", last60.filter((m) => m.a[0] === "E" && m.b[0] === "E").length);
console.log("ledger 字段:", Object.keys(M[0]).join(","));
const rl = M.map((m) => (m.rationale || "").length);
console.log("rationale 长度: min", Math.min(...rl), "median", rl.slice().sort((a, b) => a - b)[Math.floor(rl.length / 2)], "max", Math.max(...rl));

console.log("\n=== 位置偏置");
const aWins = M.filter((m) => m.winner === m.a).length;
console.log(`winner=a: ${aWins}/${M.length} = ${(100 * aWins / M.length).toFixed(1)}%  (50% 为无偏)`);
const hWin = M.filter((m) => (m.a[0] === "H") === (m.winner[0] === "H") && m.a[0] !== m.b[0]);
console.log(`H vs E 的 60 场中 H 胜: ${hWin.filter((m) => m.winner[0] === "H").length}/60`);

console.log("\n=== 字段漂移：all_labeled vs extras");
const k1 = Object.keys(LAB.H01).sort(), k2 = Object.keys(EXT.H01).sort();
console.log("all_labeled keys:", k1.join(","));
console.log("extras keys     :", k2.join(","));
console.log("extras 独有:", k2.filter((k) => !k1.includes(k)).join(",") || "none");
console.log("all_labeled 独有:", k1.filter((k) => !k2.includes(k)).join(",") || "none");
const ao = LAB.H01.anticipated_outcomes || "";
console.log("\nH01 anticipated_outcomes 里是否塞进了 DISC 文本:", /discriminat/i.test(ao) || ao.includes((EXT.H01.discriminating_prediction || "xx").slice(0, 60)));
console.log("  AO 前 180:", ao.slice(0, 180));
console.log("  DISC 前 120:", (EXT.H01.discriminating_prediction || "").slice(0, 120));

console.log("\n=== 语义去重/dedup 痕迹");
const titles = Object.entries(LAB).map(([k, v]) => [k, v.title]);
console.log("labels:", titles.length, "| 不同 title:", new Set(titles.map((x) => x[1])).size);

console.log("\n=== 引用统计");
let cites = 0, doiNull = 0, docs = new Set();
for (const [k, v] of Object.entries(LAB)) for (const c of v.citations || []) { cites++; if (!c.doi) doiNull++; if (c.doi) docs.add(c.doi); }
console.log(`citations 总数 ${cites}，无 DOI ${doiNull}，唯一 DOI ${docs.size}`);
const byLabel = Object.entries(LAB).map(([k, v]) => [k, (v.citations || []).length]).sort((a, b) => a[1] - b[1]);
console.log("引用最少:", byLabel.slice(0, 3).map((x) => x.join(":")).join(" "), "| 最多:", byLabel.slice(-3).map((x) => x.join(":")).join(" "));
