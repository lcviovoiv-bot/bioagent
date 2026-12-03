#!/usr/bin/env node
/**
 * parity-ledger-dispatch-diff.mjs — 复算"旧派发口径会多派多少条"
 *
 * 同一份 MANIFEST，两种 classify 结果的差：
 *   legacy : domain.startsWith("ui.") && status === "partial" → improv_ui
 *            （旧版 parity-ledger.mjs:83-90，判据是"src 里有这个字符串"）
 *   checked: 同一条还必须在 docs/biomni-parity/evidence/runtime-controls/*.json
 *            里命中 sha1(tag|name|state)（行 id 尾部 6 位），否则记为未测量
 *
 * 只读，不写任何文件。用途：把"613 → 130"这个结论变成随时可复算的数字。
 *
 * 用法：
 *   node scripts/parity-ledger-dispatch-diff.mjs
 *   node scripts/parity-ledger-dispatch-diff.mjs --manifest docs/biomni-parity/MANIFEST-20261110.json
 *   node scripts/parity-ledger-dispatch-diff.mjs --json
 *
 * 退出码：0 = 正常输出；1 = 输入缺失。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PARITY = join(ROOT, "docs", "biomni-parity");
const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const MANIFEST = arg("--manifest", join(PARITY, "MANIFEST-20261105.json"));
const AS_JSON = argv.includes("--json");
const EVIDENCE_DIR = join(PARITY, "evidence", "runtime-controls");

if (!existsSync(MANIFEST)) {
  console.error("missing manifest: " + MANIFEST);
  process.exit(1);
}

// 与 parity-ledger.mjs / tests/parity-control-evidence.test.ts 同一条判据。
const observed = new Set();
const evidenceFiles = existsSync(EVIDENCE_DIR)
  ? readdirSync(EVIDENCE_DIR).filter((n) => n.endsWith(".json")).sort()
  : [];
for (const name of evidenceFiles) {
  let doc;
  try {
    doc = JSON.parse(readFileSync(join(EVIDENCE_DIR, name), "utf8").replace(/^\uFEFF/, ""));
  } catch {
    continue;
  }
  for (const page of Object.values(doc.pages || {})) {
    if (page.error) continue; // 抓取失败不算证据
    for (const c of page.controls || []) {
      observed.add(createHash("sha1").update(`${c.tag}|${c.name}|${c.state}`).digest("hex").slice(0, 6));
    }
  }
}
const shaOf = (id) => {
  const m = /-([0-9a-f]{6})$/.exec(id);
  return m ? m[1] : null;
};
const seen = (row) => {
  const s = shaOf(row.id);
  return !!(s && observed.has(s));
};

const manifest = JSON.parse(readFileSync(MANIFEST, "utf8").replace(/^\uFEFF/, ""));
const rows = manifest.rows || [];

// ui.control 的 id 带 sha1(tag|name|state)，可以拿运行时抓包对账；
// ui.page / ui.state 没有控件三元组，抓包文件在仓库即视为"只差像素比对"，
// 两种口径下都留在 improv_ui（所以差异只可能出现在 ui.control）。
const byDomain = {};
for (const r of rows) {
  if (!r.domain.startsWith("ui.") || r.status !== "partial") continue;
  const d = (byDomain[r.domain] = byDomain[r.domain] || { total: 0, legacy: 0, checked: 0 });
  d.total++;
  d.legacy++;
  if (r.domain !== "ui.control" || seen(r)) d.checked++;
}

const sum = (k) => Object.values(byDomain).reduce((s, v) => s + v[k], 0);
const legacy = sum("legacy");
const checked = sum("checked");
const report = {
  manifest: relative(ROOT, MANIFEST).split("\\").join("/"),
  rows: rows.length,
  evidence_files: evidenceFiles,
  by_domain: byDomain,
  improv_ui: { legacy, checked, delta: legacy - checked },
  reassigned_to_unmeasured: legacy - checked,
};

if (AS_JSON) {
  console.log(JSON.stringify(report, null, 1));
} else {
  console.log(`manifest ${basename(MANIFEST)}  ${rows.length} 行  证据文件 ${evidenceFiles.length} 个`);
  console.log("\ndomain        partial   legacy_improv_ui   checked_improv_ui");
  for (const d of Object.keys(byDomain).sort()) {
    const v = byDomain[d];
    console.log(`  ${d.padEnd(12)} ${String(v.total).padStart(6)} ${String(v.legacy).padStart(16)} ${String(v.checked).padStart(18)}`);
  }
  console.log(`  ${"TOTAL".padEnd(12)} ${String(sum("total")).padStart(6)} ${String(legacy).padStart(16)} ${String(checked).padStart(18)}`);
  console.log(`\nimprov_ui: legacy ${legacy} → checked ${checked}（少 ${legacy - checked} 条，转为未测量/先抓包）`);
  console.log("说明：legacy = 旧版 parity-ledger.mjs 的 status→disposition 映射；checked = 追加运行时证据校验后的结果。");
  const ctl = byDomain["ui.control"] || { legacy: 0, checked: 0 };
  console.log(`注意：差异只可能来自 ui.control（${ctl.legacy}→${ctl.checked}），ui.page/ui.state 两种口径都留在 improv_ui。`);
  console.log("同输入才可比：613 来自 MANIFEST-20261105.json，130 来自 MANIFEST-20261110.json，不要跨清单相减。");
}
