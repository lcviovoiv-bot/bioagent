#!/usr/bin/env node
/**
 * 一次对比的汇总入口：基线目录 vs 当前目录。
 *
 * 判定（手册 §4.3）：每个 state 必须同时满足
 *   - 像素差 <= --max-pct（默认 2%）
 *   - DOM 文本与控件数量一致（默认按分类控件严格比较）
 * 另外要求两侧捕获环境一致（浏览器版本 / 时区 / 语言 / DPR / 视口），
 * 否则像素比较没有意义（见 README「已知局限」）。
 *
 * 用法：
 *   node scripts/pixel-diff/compare.mjs --baseline <dir> --current <dir> --out report.json [--markdown report.md]
 *
 * 退出码：0 全部通过；1 有 state 不通过；2 参数/读取错误。
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, basename } from "node:path";
import { parseArgs, getString, getNumber, getBoolean, getList, helpRequested } from "./lib/args.mjs";
import { comparePngFiles, DEFAULT_MAX_DIFF_PCT, DEFAULT_PIXEL_THRESHOLD } from "./lib/diff.mjs";
import { compareMetrics } from "./lib/metrics.mjs";

const SPEC = {
  baseline: { type: "string" },
  current: { type: "string" },
  out: { type: "string" },
  markdown: { type: "string" },
  "diffs-dir": { type: "string" },
  threshold: { type: "number" },
  "channel-mode": { type: "string" },
  "max-pct": { type: "number" },
  "loose-controls": { type: "boolean" },
  "strict-forms": { type: "boolean" },
  "allow-env-mismatch": { type: "boolean" },
  "allow-extra": { type: "boolean" },
  state: { type: "list" },
  json: { type: "boolean" },
  help: { type: "boolean" },
  h: { type: "boolean" },
};

const USAGE = `汇总比较两个 capture.mjs 产物目录

用法：
  node scripts/pixel-diff/compare.mjs --baseline <dir> --current <dir> --out <report.json> [选项]

选项：
  --markdown <path>        额外写出 Markdown 报告
  --diffs-dir <dir>        差异图目录，默认 <report 目录>/diffs
  --threshold <n>          单像素差异阈值，默认 ${DEFAULT_PIXEL_THRESHOLD}（sum RGB 口径）
  --channel-mode <sum|max> 默认 sum
  --max-pct <n>            像素差通过线，默认 ${DEFAULT_MAX_DIFF_PCT}（手册 §4.3）
  --loose-controls         只比控件总数，不比分类数量
  --strict-forms           表单值不一致也判 FAIL
  --allow-env-mismatch     环境不一致只告警，不判 FAIL
  --allow-extra            当前侧多出的 state 只告警，不判 FAIL
  --state <name>           只比较指定 state，可重复
  --json                   JSON 输出汇总
  --help                   显示帮助

退出码：0 全部通过；1 存在不通过；2 参数/读取错误。
`;

const SKIP_JSON_FILES = new Set(["capture-summary.json", "plan.json"]);

function logError(message) {
  process.stderr.write(`${message}\n`);
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function listViewportDirs(root) {
  const entries = readdirSync(root, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function listStateFiles(viewportDir) {
  return readdirSync(viewportDir)
    .filter((name) => name.endsWith(".json") && !SKIP_JSON_FILES.has(name))
    .sort();
}

function collectStateKeys(root) {
  const keys = [];
  for (const viewport of listViewportDirs(root)) {
    const viewportDir = join(root, viewport);
    if (!statSync(viewportDir).isDirectory()) continue;
    for (const file of listStateFiles(viewportDir)) {
      keys.push({ viewport, state: basename(file, ".json"), json: join(viewportDir, file) });
    }
  }
  return keys;
}

function compareEnv(baseline, current) {
  const diffs = [];
  const baselineEnv = (baseline.metrics && baseline.metrics.env) || {};
  const currentEnv = (current.metrics && current.metrics.env) || {};
  for (const field of ["timezone", "locale", "devicePixelRatio", "innerWidth", "innerHeight"]) {
    if (baselineEnv[field] !== currentEnv[field]) {
      diffs.push(`${field}: ${JSON.stringify(baselineEnv[field])} ≠ ${JSON.stringify(currentEnv[field])}`);
    }
  }
  if (baseline.viewport && current.viewport) {
    if (baseline.viewport.width !== current.viewport.width || baseline.viewport.height !== current.viewport.height) {
      diffs.push(
        `viewport: ${baseline.viewport.width}x${baseline.viewport.height} ≠ ${current.viewport.width}x${current.viewport.height}`,
      );
    }
  }
  const baselineBrowser =
    (baseline.browser && (baseline.browser.product || baseline.browser.browser)) || "";
  const currentBrowser = (current.browser && (current.browser.product || current.browser.browser)) || "";
  if (baselineBrowser !== currentBrowser) {
    diffs.push(`browser: ${baselineBrowser || "(空)"} ≠ ${currentBrowser || "(空)"}`);
  }
  return { ok: diffs.length === 0, diffs };
}

function ensureParent(path) {
  mkdirSync(dirname(path), { recursive: true });
}

function buildMarkdown(report) {
  const lines = [];
  lines.push("# 像素 + DOM 对比报告");
  lines.push("");
  lines.push(`- 生成时间：${report.generatedAt}`);
  lines.push(`- 基线目录：\`${report.baselineRoot}\``);
  lines.push(`- 当前目录：\`${report.currentRoot}\``);
  lines.push(`- 判定阈值：像素差 ≤ ${report.thresholds.maxDiffPct}%；单像素阈值 ${report.thresholds.pixelThreshold.value}（${report.thresholds.pixelThreshold.channelMode}）`);
  lines.push(`- 判定：**${report.verdict === "pass" ? "PASS" : "FAIL"}**（${report.summary.passed}/${report.summary.total} 个 state 通过）`);
  lines.push("");
  lines.push("| 视口 | 状态 | 像素差 % | DOM 文本 | 控件 | 环境 | 判定 |");
  lines.push("|---|---|---:|---|---|---|---|");
  for (const state of report.states) {
    const pixel = state.pixel ? `${state.pixel.diffPct}` : "—";
    const text = state.dom ? (state.dom.text.pass ? "一致" : "不一致") : "—";
    const controls = state.dom ? (state.dom.controls.pass ? "一致" : `不一致（${state.dom.controls.baselineTotal}→${state.dom.controls.currentTotal}）`) : "—";
    const env = state.env ? (state.env.ok ? "一致" : "不一致") : "—";
    lines.push(
      `| ${state.viewport} | ${state.state} | ${pixel} | ${text} | ${controls} | ${env} | ${state.pass ? "PASS" : "FAIL"} |`,
    );
  }
  lines.push("");
  const failed = report.states.filter((state) => !state.pass);
  if (failed.length) {
    lines.push("## 未通过明细");
    lines.push("");
    for (const state of failed) {
      lines.push(`### ${state.viewport}/${state.state}`);
      for (const reason of state.reasons) lines.push(`- ${reason}`);
      lines.push("");
    }
  }
  const extra = report.unexpected || [];
  if (extra.length) {
    lines.push("## 当前侧多出的 state");
    for (const item of extra) lines.push(`- ${item.viewport}/${item.state}`);
    lines.push("");
  }
  lines.push("## 阈值来源");
  lines.push("");
  lines.push(`- 像素差 ≤ ${report.thresholds.maxDiffPct}%，同时 DOM 文本与控件数量完全一致：\`docs/biomni-1to1-agent-handoff-20261109.md\` §4.3。`);
  lines.push(`- 单像素阈值 ${report.thresholds.pixelThreshold.value}（sum RGB）：沿用 \`docs/biomni-parity/PIXEL-DIFF-20261106.md\` 的既有做法。`);
  lines.push("");
  lines.push("> 只满足像素差或 DOM 任一项不算通过；两项必须同时满足。");
  lines.push("");
  return lines.join("\n");
}

function printStateLine(state) {
  const parts = [];
  if (state.pixel) parts.push(`像素差 ${state.pixel.diffPct}%${state.pixel.pass ? " ≤" : " >"} ${state.pixel.maxPct}%`);
  if (state.dom) parts.push(`DOM ${state.dom.pass ? "一致" : "不一致"}`);
  if (state.env) parts.push(`环境 ${state.env.ok ? "一致" : "不一致"}`);
  const status = state.pass ? "PASS" : "FAIL";
  process.stdout.write(`[${status}] ${state.viewport}/${state.state}  ${parts.join(" | ")}\n`);
  if (!state.pass) {
    for (const reason of state.reasons) process.stdout.write(`        - ${reason}\n`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2), SPEC);
  if (helpRequested(args)) {
    process.stdout.write(USAGE);
    return 0;
  }

  const baselineRoot = getString(args, "baseline", null);
  const currentRoot = getString(args, "current", null);
  const outPath = getString(args, "out", null);
  if (!baselineRoot || !currentRoot || !outPath) {
    throw new Error("缺少 --baseline / --current / --out（用 --help 查看用法）");
  }
  for (const root of [baselineRoot, currentRoot]) {
    if (!existsSync(root)) throw new Error(`目录不存在：${root}`);
  }

  const channelMode = getString(args, "channel-mode", "sum");
  if (!["sum", "max"].includes(channelMode)) throw new Error(`--channel-mode 只支持 sum / max，收到：${channelMode}`);
  const options = {
    threshold: getNumber(args, "threshold", DEFAULT_PIXEL_THRESHOLD),
    channelMode,
    maxPct: getNumber(args, "max-pct", DEFAULT_MAX_DIFF_PCT),
    strictControls: !getBoolean(args, "loose-controls", false),
    strictForms: getBoolean(args, "strict-forms", false),
    allowEnvMismatch: getBoolean(args, "allow-env-mismatch", false),
    allowExtra: getBoolean(args, "allow-extra", false),
    stateFilter: getList(args, "state"),
  };

  const diffsDir = getString(args, "diffs-dir", join(dirname(outPath), "diffs"));
  mkdirSync(diffsDir, { recursive: true });

  const baselineKeys = collectStateKeys(baselineRoot);
  const currentKeys = collectStateKeys(currentRoot);
  const currentKeySet = new Set(currentKeys.map((key) => `${key.viewport}/${key.state}`));
  const baselineKeySet = new Set(baselineKeys.map((key) => `${key.viewport}/${key.state}`));

  const states = [];
  const errors = [];

  for (const key of baselineKeys) {
    const label = `${key.viewport}/${key.state}`;
    if (options.stateFilter.length && !options.stateFilter.includes(key.state)) continue;

    const currentKey = currentKeys.find((item) => item.viewport === key.viewport && item.state === key.state);
    const baselineMeta = readJson(key.json);
    const baselinePng = join(dirname(key.json), `${key.state}.png`);

    if (!currentKey) {
      states.push({
        viewport: key.viewport,
        state: key.state,
        pass: false,
        reasons: ["当前侧缺少该 state 的截图/指标（未抓取或抓取失败）"],
      });
      continue;
    }
    const currentMeta = readJson(currentKey.json);
    const currentPng = join(dirname(currentKey.json), `${key.state}.png`);

    if (!existsSync(baselinePng) || !existsSync(currentPng)) {
      states.push({
        viewport: key.viewport,
        state: key.state,
        pass: false,
        reasons: [
          !existsSync(baselinePng) ? `基线缺少 PNG：${baselinePng}` : `当前缺少 PNG：${currentPng}`,
        ],
      });
      continue;
    }

    const reasons = [];
    let pixel = null;
    let dom = null;
    let env = null;

    try {
      const diffPngPath = join(diffsDir, key.viewport, `${key.state}.png`);
      ensureParent(diffPngPath);
      const diff = comparePngFiles(baselinePng, currentPng, {
        threshold: options.threshold,
        channelMode: options.channelMode,
        maxPct: options.maxPct,
        diffPngPath,
      });
      const { mask, ...summary } = diff;
      pixel = { ...summary, diffImage: diffPngPath };
      if (!pixel.pass) reasons.push(`像素差 ${pixel.diffPct}% > ${pixel.maxPct}%`);
    } catch (error) {
      reasons.push(`像素比较失败：${error.message}`);
    }

    try {
      dom = compareMetrics(baselineMeta.metrics, currentMeta.metrics, {
        strictControls: options.strictControls,
        strictForms: options.strictForms,
      });
      if (!dom.pass) reasons.push(...dom.reasons);
    } catch (error) {
      reasons.push(`DOM 比较失败：${error.message}`);
      errors.push({ label, error: error.message });
    }

    env = compareEnv(baselineMeta, currentMeta);
    if (!env.ok) {
      const message = `捕获环境不一致：${env.diffs.join("；")}`;
      if (options.allowEnvMismatch) env.warnings = [message];
      else reasons.push(message);
    }

    states.push({
      viewport: key.viewport,
      state: key.state,
      url: baselineMeta.state ? baselineMeta.state.url : null,
      pass: reasons.length === 0,
      reasons,
      pixel,
      dom,
      env,
    });
  }

  const unexpected = [];
  for (const key of currentKeys) {
    const label = `${key.viewport}/${key.state}`;
    if (baselineKeySet.has(label)) continue;
    unexpected.push({ viewport: key.viewport, state: key.state });
    if (!options.allowExtra) {
      states.push({
        viewport: key.viewport,
        state: key.state,
        pass: false,
        reasons: ["当前侧存在基线没有的 state（计划漂移；用 --allow-extra 仅告警）"],
      });
    }
  }

  const passed = states.filter((state) => state.pass).length;
  const failed = states.length - passed;
  const verdict = failed === 0 && states.length > 0 ? "pass" : "fail";

  const report = {
    schemaVersion: 1,
    tool: "scripts/pixel-diff/compare.mjs",
    generatedAt: new Date().toISOString(),
    baselineRoot,
    currentRoot,
    thresholds: {
      maxDiffPct: options.maxPct,
      pixelThreshold: { value: options.threshold, channelMode: options.channelMode },
      domRule: options.strictControls ? "textHash + controlsTotal + 分类控件数量" : "textHash + controlsTotal",
      sources: {
        maxDiffPct: "docs/biomni-1to1-agent-handoff-20261109.md §4.3",
        pixelThreshold: "docs/biomni-parity/PIXEL-DIFF-20261106.md（sum RGB > 30）",
      },
    },
    options,
    environment: {
      baselineBrowser: baselineKeys.length ? readJson(baselineKeys[0].json).browser || null : null,
      currentBrowser: currentKeys.length ? readJson(currentKeys[0].json).browser || null : null,
    },
    states,
    unexpected: options.allowExtra ? unexpected : [],
    summary: {
      total: states.length,
      passed,
      failed,
      totalBaselineStates: baselineKeys.length,
      totalCurrentStates: currentKeys.length,
    },
    verdict,
  };

  ensureParent(outPath);
  writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
  const markdownPath = getString(args, "markdown", null);
  if (markdownPath) {
    ensureParent(markdownPath);
    writeFileSync(markdownPath, buildMarkdown(report), "utf8");
  }

  if (getBoolean(args, "json", false)) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    for (const state of states) printStateLine(state);
    process.stdout.write(
      `\n汇总：${passed}/${states.length} 通过，判定 ${verdict.toUpperCase()}。报告：${outPath}${markdownPath ? `，Markdown：${markdownPath}` : ""}\n`,
    );
  }

  if (errors.length) return 2;
  return verdict === "pass" ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    logError(`ERROR: ${error && error.stack ? error.stack : error}`);
    process.exitCode = 2;
  });
