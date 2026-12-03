import fs from "node:fs";
const D = "E:/tmp/biomni-swarm-20261125/artifacts/ws-r3";
const load = (n) => { const j = JSON.parse(fs.readFileSync(`${D}/reviews/${n}.json`, "utf8")); return Array.isArray(j) ? j : j.reviews; };
const R = ["reviewer_a", "reviewer_b", "reviewer_c", "reviewer_d"].flatMap((n) => load(n).map((x) => ({ ...x, who: n })));
console.log("reviews:", R.length);

const has = (s) => typeof s === "string" && s.trim().length > 0 && !/^none|^no |^n\/a/i.test(s.trim());
const citeIssue = R.filter((r) => has(r.citation_issues));
const discWeak = R.filter((r) => has(r.discriminator_assessment) && /not|fail|weak|does not|insufficient|partial/i.test(r.discriminator_assessment));
const sharper = R.filter((r) => has(r.sharper_discriminator));
console.log(`citation_issues 非空: ${citeIssue.length}/${R.length}`);
console.log(`discriminator_assessment 判为不足: ${discWeak.length}/${R.length}`);
console.log(`给出 sharper_discriminator: ${sharper.length}/${R.length}`);

let ev = 0, sup = 0, con = 0, qual = 0; const doi = new Set();
R.forEach((r) => (r.evidence || []).forEach((e) => { ev++; if (e.supports_or_contradicts === "supports") sup++; else if (e.supports_or_contradicts === "contradicts") con++; else qual++; if (e.doi) doi.add(e.doi); }));
console.log(`评审引用证据 ${ev} 条：supports ${sup} / contradicts ${con} / qualifies ${qual}；唯一 DOI ${doi.size}`);

const LAB = JSON.parse(fs.readFileSync(D + "/hypotheses_all_labeled.json", "utf8"));
const gDoi = new Set(); Object.values(LAB).forEach((h) => (h.citations || []).forEach((c) => c.doi && gDoi.add(c.doi)));
let overlap = 0; doi.forEach((d) => gDoi.has(d) && overlap++);
console.log(`评审 DOI 与生成方 DOI 重合 ${overlap}/${doi.size} = ${(100 * overlap / doi.size).toFixed(1)}%（重合越低越独立）`);

const assumptions = R.flatMap((r) => r.assumptions || []);
const plaus = {}; assumptions.forEach((a) => (plaus[a.plausibility] = (plaus[a.plausibility] || 0) + 1));
console.log(`假设审计 ${assumptions.length} 条:`, JSON.stringify(plaus));

// 血缘
const parents = {}; Object.entries(LAB).forEach(([k, v]) => { if (v.parents) parents[k] = v.parents; });
const pAll = Object.values(parents).flat();
console.log(`\n进化变体 ${Object.keys(parents).length} 个，父引用 ${pAll.length} 次，去重父 ${new Set(pAll).size}；父里含 E 的:`, pAll.filter((p) => p[0] === "E").length);
console.log("每个变体的父数量:", Object.entries(parents).map(([k, v]) => `${k}:${v.length}`).join(" "));

// 每条假设的引用数分布 vs brief 要求 8-12
const counts = Object.values(LAB).map((h) => (h.citations || []).length).sort((a, b) => a - b);
const inBand = counts.filter((c) => c >= 8 && c <= 12).length;
console.log(`\n引用数 min ${counts[0]} median ${counts[Math.floor(counts.length / 2)]} max ${counts[counts.length - 1]}；落在 8-12 的 ${inBand}/33`);
