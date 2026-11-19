#!/usr/bin/env node
/**
 * parity-ledger.mjs — Phase 0 账本收敛工具
 *
 * 只读取 docs/biomni-parity/MANIFEST-*.json，产出一份带处置（disposition）的账本。
 * 绝不修改 MANIFEST，绝不调用 npm run parity:manifest。
 *
 * 处置分类（disposition）：
 *   verified_full   有上游回执的 full（当前恒为 0，回执由 parity-receipt.py 产出）
 *   full_no_receipt full 但无上游回执 —— 按方案的完成定义，这类不能算真 full
 *   improv_ui       界面 partial，源码已有 label，只差同环境像素比对
 *   improv_impl     工具行，需要改成调用上游实现
 *   blocked_dep     需要先装包（scipy/pandas/...），装包前不可动
 *   frozen_external 外部营销/计费页，BioAgent 源码永久不会有
 *   frozen_gap      源码确实缺该 label，按方案「不补页面」冻结
 *   frozen_keep     fail-closed 拒绝实现 / 内核 / R，按方案保持
 *
 * 用法：node scripts/parity-ledger.mjs [--manifest docs/biomni-parity/MANIFEST-20261110.json]
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const argManifest = process.argv.indexOf("--manifest");
// 默认输入改为 1758 行的 MANIFEST-20261110.json（CANONICAL §一）：
// 用 1616 那份派发会把 142 个能力点整片漏掉（LEDGER-VERDICT §6.4）。
const MANIFEST = argManifest > 0
  ? join(ROOT, process.argv[argManifest + 1])
  : join(ROOT, "docs", "biomni-parity", "MANIFEST-20261110.json");
const OUT = join(ROOT, "docs", "biomni-parity", "LEDGER-20261113.json");

/* 运行时证据：ui.* 行的 partial 必须能被一条抓包记录复现，
 * 判据是 id 尾部的 sha1(tag|name|state)。查不到就按"未测量"派发，
 * 不能像旧版那样凭 status === partial 直接写"抓包已渲染"。 */
const RUNTIME_DIR = join(ROOT, "docs", "biomni-parity", "evidence", "runtime-controls");
const observedControls = new Set();
if (existsSync(RUNTIME_DIR)) {
  for (const name of readdirSync(RUNTIME_DIR).filter((n) => n.endsWith(".json"))) {
    let doc;
    try {
      doc = JSON.parse(readFileSync(join(RUNTIME_DIR, name), "utf8").replace(/^\uFEFF/, ""));
    } catch {
      continue;
    }
    for (const page of Object.values(doc.pages || {})) {
      if (page.error) continue;
      for (const c of page.controls || []) {
        observedControls.add(createHash("sha1").update(`${c.tag}|${c.name}|${c.state}`).digest("hex").slice(0, 6));
      }
    }
  }
}
const rowSha = (id) => {
  const m = /-([0-9a-f]{6})$/.exec(id);
  return m ? m[1] : null;
};
const hasRuntimeEvidence = (row) => {
  const s = rowSha(row.id);
  return !!(s && observedControls.has(s));
};

/* 证据链：若 EVIDENCE 存在，把 verified_dual 的工具行升级为 verified_full。 */
const EVIDENCE = join(ROOT, "docs", "biomni-parity", "EVIDENCE-20261113.json");
let evidence = {};
try {
  const e = JSON.parse(readFileSync(EVIDENCE, "utf8"));
  for (const r of e.rows || []) evidence[r.tool] = r.verdict;
} catch { /* 无证据文件时保持全量 full_no_receipt */ }

const raw = readFileSync(MANIFEST, "utf8");
const manifestSha = createHash("sha256").update(raw).digest("hex");
const m = JSON.parse(raw);

/** 上游依赖缺口：来自对 upstream/biomni 的实际 import 核对，见 REVIEW 文档。 */
const DEP_GAP = {
  scipy: [
    "analyze_abr_waveform_p1_metrics",
    "perform_cosinor_analysis",
    "quantify_biofilm_biomass_crystal_violet",
    "estimate_alpha_particle_radiotherapy_dosimetry",
    "analyze_hemodynamic_data",
    "analyze_endolysosomal_calcium_dynamics",
    "analyze_itc_binding_thermodynamics",
    "analyze_radiolabeled_antibody_biodistribution",
    "estimate_cell_cycle_phase_durations",
    "simulate_generalized_lotka_volterra_dynamics",
    "simulate_thyroid_hormone_pharmacokinetics",
    "simulate_microbial_population_dynamics",
  ],
  pandas: [
    "analyze_fatty_acid_composition_by_gc",
    "analyze_accelerated_stability_of_pharmaceutical_formulations",
    "analyze_atp_luminescence_assay",
    "enumerate_bacterial_cfu_by_serial_dilution",
  ],
};

/** 外部营销/计费页面族：这些页面 BioAgent 不实现，行天然不适用。 */
const EXTERNAL_PAGE = /(pricing|billing|upgrade_external|whats_new)/i;

const depFor = (symbol) => {
  if (DEP_GAP.scipy.includes(symbol)) return "scipy";
  if (DEP_GAP.pandas.includes(symbol)) return "pandas";
  return null;
};

const symbolOf = (row) => row.id.replace(/^tool\.offline\./, "");

/** 单行分类。规则必须可解释：每条都带 reason。 */
function classify(row) {
  const { domain, status } = row;

  if (domain.startsWith("ui.")) {
    if (status === "unverified") {
      const queued = /queued for capture/i.test(row.notes || "");
      return {
        disposition: "unverified_unmeasured",
        blocking: queued ? "credential" : "no-capture-plan",
        reason: queued
          ? "已排进 plan.authed.json，等登录态；尚未采集，不得按「已渲染」派工"
          : "无采集计划（COVERAGE-20261113.md 六类排除项）；未测量，不代表缺失",
      };
    }
    if (status === "partial") {
      // ui.control 的 partial 必须能被运行时抓包复现（id 尾部带 sha1(tag|name|state)）；
      // ui.page / ui.state 没有控件三元组，只能核抓包文件是否在仓库里。
      if (domain === "ui.control" && !hasRuntimeEvidence(row)) {
        return {
          disposition: "unverified_unmeasured",
          blocking: "capture",
          reason: "manifest 标 partial，但运行时抓包里找不到 sha1(tag|name|state)；按未测量处理，先抓包再谈像素比对",
        };
      }
      const captureInRepo = !!row.reference && existsSync(join(ROOT, row.reference));
      return {
        disposition: "improv_ui",
        blocking: "pixel-diff",
        reason: captureInRepo
          ? "抓包文件在仓库（" + row.reference + "）；缺同环境像素/DOM 比对"
          : "manifest 标 partial，但抓包文件不在仓库；先复核证据再派工",
      };
    }
    if (status === "n/a") {
      return {
        disposition: "frozen_external",
        blocking: null,
        reason: "provider-hosted 页面，不归本产品渲染",
      };
    }
    if (status === "missing") {
      if (EXTERNAL_PAGE.test(row.reference || "")) {
        return {
          disposition: "frozen_external",
          blocking: null,
          reason: "营销/计费/升级页外链，BioAgent 源码不实现该页面",
        };
      }
      return {
        disposition: "frozen_gap",
        blocking: null,
        reason: "抓包有、src 无该 label；按方案「不补页面、不盖章」冻结",
      };
    }
    if (status === "full") {
      return { disposition: "full_no_receipt", blocking: null, reason: "ui full 无运行时 DOM 证据" };
    }
  }

  if (domain === "tool.offline") {
    const symbol = symbolOf(row);
    const dep = depFor(symbol);
    if (evidence[symbol] === "verified_dual" || evidence[symbol] === "verified_full") {
      return { disposition: "verified_full", blocking: null, reason: "产机上游回执 pass（真实解释器，对照冻结夹具）" };
    }
    if (evidence[symbol] === "upstream_import_blocked") {
      return { disposition: "blocked_dependency", blocking: null, reason: "上游导入受阻（缺包），回执未通过" };
    }
    if (status === "full") {
      return {
        disposition: "full_no_receipt",
        blocking: dep ? `dep:${dep}` : "none",
        reason: dep
          ? `notes 仅写 mirrored from；本地为手写复刻，切上游需 ${dep}`
          : "notes 仅写 mirrored from；无上游执行回执",
      };
    }
    return {
      disposition: "improv_impl",
      blocking: dep ? `dep:${dep}` : "none",
      reason: "offline 工具非 full，需走上游实现并出回执",
    };
  }

  if (domain === "tool.matrix" || domain === "tool.audit") {
    if (status === "fail-closed") {
      return { disposition: "frozen_keep", blocking: null, reason: "显式拒绝实现，按方案保持" };
    }
    if (status === "partial") {
      return { disposition: "improv_impl", blocking: "dep:review", reason: "矩阵/审计行 partial，需核对上游依赖" };
    }
    if (status === "missing") {
      return { disposition: "frozen_gap", blocking: null, reason: "矩阵行缺失，未实现" };
    }
    return { disposition: "full_no_receipt", blocking: null, reason: "静态声明，无上游回执" };
  }

  if (domain === "kernel.r") {
    return { disposition: "frozen_keep", blocking: null, reason: "R 运行时按方案保持 partial，不提交 yhbatch" };
  }
  if (domain === "kernel.a1") {
    if (status === "full") return { disposition: "full_no_receipt", blocking: null, reason: "A1 内核契约，无运行回执" };
    return { disposition: "frozen_keep", blocking: null, reason: "内核为草稿，不安装、不抢端口" };
  }

  if (domain.startsWith("api.")) {
    if (status === "full") {
      return { disposition: "full_no_receipt", blocking: null, reason: "契约测试，方案明确不升线上 HTTP 演练" };
    }
    return { disposition: "improv_impl", blocking: null, reason: "API 契约测试待补" };
  }

  return { disposition: "frozen_gap", blocking: null, reason: "未分类" };
}

const rows = m.rows.map((row) => {
  const c = classify(row);
  return {
    id: row.id,
    domain: row.domain,
    status: row.status,
    state: row.state || "default",
    reference: row.reference || "",
    section: row.domain.startsWith("ui.") ? "ui" : row.domain.startsWith("api.") ? "api" : "tool",
    disposition: c.disposition,
    blocking: c.blocking,
    reason: c.reason,
    evidence_kind: null,
    fixture_sha256: null,
    output_sha256: null,
    env_fingerprint: null,
    owner: null,
    last_verified_at: null,
  };
});

const count = (arr, key) =>
  arr.reduce((acc, r) => ((acc[r[key]] = (acc[r[key]] || 0) + 1), acc), {});

const byDisposition = count(rows, "disposition");
const bySection = count(rows, "section");
const byBlocking = count(rows, "blocking");
const total = rows.length;

/* 目标口径：
 *   active  = 可推进集（improv_ui + improv_impl + full_no_receipt）
 *   frozen  = 结构性冻结集（frozen_* + blocked_dep 里不可动的部分）
 * 注意 blocked_dep 同时属于 improv 的必要条件，单独统计，不重复计入分母。
 * unverified_unmeasured 单列：它不是"待办"，是"还没测"——混进 active 会把
 * 阻塞规模虚报（LEDGER-VERDICT §6.5：613 vs 175）。 */
const ACTIVE = ["improv_ui", "improv_impl", "full_no_receipt"];
const FROZEN = ["frozen_external", "frozen_gap", "frozen_keep"];
const UNMEASURED = ["unverified_unmeasured"];
const active = rows.filter((r) => ACTIVE.includes(r.disposition)).length;
const frozen = rows.filter((r) => FROZEN.includes(r.disposition)).length;
const verified = byDisposition.verified_full || 0;
const unmeasured = rows.filter((r) => UNMEASURED.includes(r.disposition)).length;

const out = {
  schema: "bioagent.parity-ledger/v2",
  generatedFor: "2026-11-13",
  revision: 2,
  source: {
    manifest: relative(ROOT, MANIFEST).split("\\").join("/"),
    manifestGeneratedFor: m.generatedFor,
    manifestSha256: manifestSha,
    manifestTotal: m.summary?.total ?? total,
    runtimeControlsDir: existsSync(RUNTIME_DIR) ? relative(ROOT, RUNTIME_DIR).split("\\").join("/") : null,
  },
  summary: {
    total,
    byDisposition,
    bySection,
    byBlocking,
    goals: {
      activeDenominator: active,
      frozenDenominator: frozen,
      unmeasuredDenominator: unmeasured,
      verifiedFull: verified,
      activeCoverage: active ? Number(((verified / active) * 100).toFixed(1)) : 0,
      // 真 full 比例 = 有回执的 full / 可推进集；0 不是目标，分母也不是通过率
      note: verified === 0
        ? "verifiedFull=0：本版没有任何 full 拿到上游回执"
        : `verifiedFull=${verified}：来自 EVIDENCE-20261113.json 的 dual/full 回执；不要把它当整站通过率`,
    },
  },
  rows,
};

writeFileSync(OUT, JSON.stringify(out, null, 1), "utf8");

console.log(`manifest  ${total} 行  sha256=${manifestSha.slice(0, 12)}`);
console.log(`bySection ${JSON.stringify(bySection)}`);
console.log("\n处置分账：");
for (const [k, v] of Object.entries(byDisposition).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${k.padEnd(18)} ${String(v).padStart(4)}`);
}
console.log(`\n可推进集(active) ${active}  冻结集(frozen) ${frozen}  未测量 ${unmeasured}  有回执 full ${verified}`);
console.log(`输出 ${OUT.replace(ROOT, ".")}`);
