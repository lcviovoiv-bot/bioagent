#!/usr/bin/env node
/**
 * 比较两张 PNG 的像素差百分比。
 *
 * 用法：
 *   node scripts/pixel-diff/pixel-diff.mjs --baseline a.png --current b.png
 *   node scripts/pixel-diff/pixel-diff.mjs --baseline a.png --current b.png --out diff.png --json
 *
 * 退出码：0 = 像素差 <= --max-pct；1 = 超过阈值；2 = 输入/解码错误。
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs, getString, getNumber, getBoolean, helpRequested } from "./lib/args.mjs";
import { comparePngFiles, DEFAULT_MAX_DIFF_PCT, DEFAULT_PIXEL_THRESHOLD } from "./lib/diff.mjs";

const SPEC = {
  baseline: { type: "string" },
  current: { type: "string" },
  out: { type: "string" },
  threshold: { type: "number" },
  "channel-mode": { type: "string" },
  "max-pct": { type: "number" },
  "neutralize-brand": { type: "boolean" },
  json: { type: "boolean" },
  help: { type: "boolean" },
  h: { type: "boolean" },
};

const USAGE = `比较两张 PNG 的像素差百分比

用法：
  node scripts/pixel-diff/pixel-diff.mjs --baseline <a.png> --current <b.png> [选项]

选项：
  --out <path>           写出差异图 PNG（未变区域压暗，变化像素标红）
  --threshold <n>        单像素差异阈值，默认 ${DEFAULT_PIXEL_THRESHOLD}（sum RGB 口径）
  --channel-mode <sum|max> 默认 sum：|ΔR|+|ΔG|+|ΔB| > threshold 记为差异像素
  --max-pct <n>          通过阈值百分比，默认 ${DEFAULT_MAX_DIFF_PCT}（手册 §4.3）
  --neutralize-brand     抹平 Biomni lime/parchment 与 DSH 蓝/白底后再比结构
  --json                 以 JSON 输出结果
  --help                 显示帮助

退出码：0 通过；1 超过阈值；2 参数/解码错误。
`;

function logError(message) {
  process.stderr.write(`${message}\n`);
}

function printHuman(result) {
  const bbox = result.bbox
    ? `差异区域 bbox=${result.bbox.width}x${result.bbox.height} @ (${result.bbox.x},${result.bbox.y})`
    : "无差异像素";
  process.stdout.write(
    [
      `尺寸：${result.width}x${result.height}（${result.totalPixels} 像素）`,
      `差异像素：${result.changedPixels}（${result.diffPct}%），阈值 ${result.threshold}（${result.channelMode}），通过线 ${result.maxPct}%`,
      `平均通道差：${result.meanAbsDiff}，最大通道差：${result.maxDiff}，${bbox}`,
      `判定：${result.pass ? "PASS" : "FAIL"}（像素差 ${result.diffPct}% ${result.pass ? "≤" : ">"} ${result.maxPct}%）`,
    ].join("\n") + "\n",
  );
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

  const channelMode = getString(args, "channel-mode", "sum");
  if (!["sum", "max"].includes(channelMode)) throw new Error(`--channel-mode 只支持 sum / max，收到：${channelMode}`);

  const outPath = getString(args, "out", null);
  if (outPath) mkdirSync(dirname(outPath), { recursive: true });

  const result = comparePngFiles(baselinePath, currentPath, {
    threshold: getNumber(args, "threshold", DEFAULT_PIXEL_THRESHOLD),
    channelMode,
    maxPct: getNumber(args, "max-pct", DEFAULT_MAX_DIFF_PCT),
    neutralizeBrand: getBoolean(args, "neutralize-brand", false),
    diffPngPath: outPath,
  });

  const { mask, ...summary } = result;
  const payload = { baseline: baselinePath, current: currentPath, ...summary };
  if (outPath) payload.diffImage = outPath;

  if (getBoolean(args, "json", false)) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    printHuman(payload);
    if (outPath) process.stdout.write(`差异图：${outPath}\n`);
  }
  return payload.pass ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    logError(`ERROR: ${error && error.message ? error.message : error}`);
    process.exitCode = 2;
  });
