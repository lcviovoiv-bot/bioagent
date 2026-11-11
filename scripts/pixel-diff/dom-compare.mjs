#!/usr/bin/env node
/**
 * 比较两份 DOM 指标（capture.mjs 产出的 <state>.json 里的 metrics）。
 *
 * 用法：
 *   node scripts/pixel-diff/dom-compare.mjs --baseline baseline/desktop-1680x1050/home.json \
 *        --current current/desktop-1680x1050/home.json
 *
 * 判定：文本 hash 相等 + 控件总数相等 +（默认）分类控件数量相等。
 * --loose-controls 只比控件总数；--strict-forms 额外要求表单值一致。
 *
 * 退出码：0 一致；1 不一致；2 输入/参数错误。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs, getString, getBoolean, helpRequested } from "./lib/args.mjs";
import { compareMetrics } from "./lib/metrics.mjs";

const SPEC = {
  baseline: { type: "string" },
  current: { type: "string" },
  out: { type: "string" },
  "loose-controls": { type: "boolean" },
  "strict-forms": { type: "boolean" },
  json: { type: "boolean" },
  help: { type: "boolean" },
  h: { type: "boolean" },
};

const USAGE = `比较两份 DOM 指标（capture.mjs 产出的 state JSON）

用法：
  node scripts/pixel-diff/dom-compare.mjs --baseline <baseline.json> --current <current.json> [选项]

选项：
  --out <path>       写出 JSON 比较结果
  --loose-controls   只比较控件总数，不比较分类控件数量
  --strict-forms     表单值不一致也判 FAIL（默认只作辅助警告）
  --json             以 JSON 输出
  --help             显示帮助

退出码：0 一致；1 不一致；2 输入错误。
`;

function loadMetrics(path) {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const metrics = raw.metrics || raw;
  if (!metrics || typeof metrics !== "object" || typeof metrics.textHash !== "string") {
    throw new Error(`不是 capture.mjs 产出的指标文件（缺少 metrics.textHash）：${path}`);
  }
  return metrics;
}

function logError(message) {
  process.stderr.write(`${message}\n`);
}

function printHuman(result) {
  const lines = [];
  lines.push(
    `文本：基线 ${result.text.baselineHash}（${result.text.baselineLength} 字符） vs 当前 ${result.text.currentHash}（${result.text.currentLength} 字符） -> ${result.text.pass ? "一致" : "不一致"}`,
  );
  lines.push(
    `控件：基线 ${result.controls.baselineTotal} vs 当前 ${result.controls.currentTotal} -> ${result.controls.pass ? "一致" : "不一致"}`,
  );
  if (result.controls.strict) {
    const diffs = Object.entries(result.controls.perType)
      .filter(([, value]) => !value.pass)
      .map(([key, value]) => `${key}: ${value.baseline} → ${value.current}`);
    lines.push(`分类控件：${diffs.length ? diffs.join("；") : "全部分类一致"}`);
  }
  const auxDiffs = [
    ["headings", "标题"],
    ["images", "图片"],
    ["tables", "表格"],
    ["dialogs", "对话框"],
    ["forms", "表单"],
    ["iframes", "iframe"],
  ]
    .filter(([key]) => result.aux[key].baseline !== result.aux[key].current)
    .map(([key, label]) => `${label}: ${result.aux[key].baseline} → ${result.aux[key].current}`);
  lines.push(`辅助指标差异：${auxDiffs.length ? auxDiffs.join("；") : "无"}`);
  if (result.warnings.length) lines.push(`警告：${result.warnings.join("；")}`);
  if (result.reasons.length) lines.push(`失败原因：${result.reasons.join("；")}`);
  lines.push(`判定：${result.pass ? "PASS" : "FAIL"}`);
  process.stdout.write(`${lines.join("\n")}\n`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2), SPEC);
  if (helpRequested(args)) {
    process.stdout.write(USAGE);
    return 0;
  }

  const baselinePath = getString(args, "baseline", null);
  const currentPath = getString(args, "current", null);
  if (!baselinePath || !currentPath) throw new Error("缺少 --baseline / --current（用 --help 查看用法）");
  for (const path of [baselinePath, currentPath]) {
    if (!existsSync(path)) throw new Error(`文件不存在：${path}`);
  }

  const result = compareMetrics(loadMetrics(baselinePath), loadMetrics(currentPath), {
    strictControls: !getBoolean(args, "loose-controls", false),
    strictForms: getBoolean(args, "strict-forms", false),
  });

  const outPath = getString(args, "out", null);
  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(
      outPath,
      JSON.stringify({ baseline: baselinePath, current: currentPath, ...result }, null, 2),
      "utf8",
    );
  }

  if (getBoolean(args, "json", false)) {
    process.stdout.write(`${JSON.stringify({ baseline: baselinePath, current: currentPath, ...result }, null, 2)}\n`);
  } else {
    printHuman(result);
  }
  return result.pass ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    logError(`ERROR: ${error && error.message ? error.message : error}`);
    process.exitCode = 2;
  });
