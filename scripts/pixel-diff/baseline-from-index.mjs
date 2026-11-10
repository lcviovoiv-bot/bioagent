#!/usr/bin/env node
/**
 * 用 REFERENCE-INDEX.json 里的已抓取 PNG 组装一个 compare.mjs 可读的「基线目录」。
 *
 * 索引只提供 PNG（`_ui_capture/pages/*.png`，Windows Chrome 抓的），没有运行时
 * metrics。本脚本：
 *   - 复制/链接 PNG 到 <out>/<viewport>/<state>.png（名字来自 plan 的 state）；
 *   - 写出 <out>/<viewport>/<state>.json 元数据（不含伪造的 DOM 指标）：
 *     `metrics` 默认写 null，并在 `baseline` 段说明来源与局限；
 *   - 若提供 --metrics <dir>（replay 采集目录），把其中同名 state 的 metrics/browser/env
 *     原样拷入，并把 `baseline.metricsSource` 标成 "replay-archived-dom"。
 *
 * 之所以不伪造 metrics：DOM 文本/控件数量是运行时指标，索引没有记录；伪造会让
 * compare.mjs 的判定失真（见 docs/biomni-parity/pixel-env/README.md §10.1/§10.13）。
 *
 * 用法：
 *   node scripts/pixel-diff/baseline-from-index.mjs --plan plan.json --out <baseline-dir>
 *        [--index docs/biomni-parity/REFERENCE-INDEX.json] [--metrics <replay-dir>]
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs, getString, getBoolean, helpRequested } from "./lib/args.mjs";

const SPEC = {
  plan: { type: "string" },
  out: { type: "string" },
  index: { type: "string" },
  metrics: { type: "string" },
  help: { type: "boolean" },
  h: { type: "boolean" },
};

const USAGE = `从参照索引组装基线目录

用法：
  node scripts/pixel-diff/baseline-from-index.mjs --plan <plan.json> --out <dir>

选项：
  --plan <path>     plan-from-index.mjs 生成的计划（必填）
  --out <dir>       基线输出目录（必填）
  --index <path>    参照索引，默认 docs/biomni-parity/REFERENCE-INDEX.json
  --metrics <dir>   可选：replay 采集目录；同名 state 的运行时 metrics 会被并入基线
  --help            显示帮助
`;

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function buildBaseline({ planPath, outDir, indexPath, metricsDir }) {
  const plan = readJson(planPath);
  const index = readJson(indexPath);
  const metaPath = planPath.replace(/\.json$/, "") + ".meta.json";
  const mapping = existsSync(metaPath) ? readJson(metaPath) : null;
  const byName = new Map();
  if (mapping && Array.isArray(mapping.states)) {
    for (const item of mapping.states) byName.set(item.name, item);
  }
  const entriesById = new Map();
  for (const entry of index.entries || []) {
    if (entry && entry.id) entriesById.set(entry.id, entry);
  }

  const viewports = Array.isArray(plan.viewports) && plan.viewports.length ? plan.viewports : [
    { name: "desktop-1680x1050", width: 1680, height: 1050 },
  ];
  const viewport = viewports[0];
  const written = [];
  const skipped = [];
  for (const state of plan.states || []) {
    const mapped = byName.get(state.name);
    const entry = mapped ? entriesById.get(mapped.id) || mapped : null;
    if (!entry || !entry.png) {
      skipped.push({ name: state.name, reason: "索引没有 png" });
      continue;
    }
    if (!existsSync(entry.png)) {
      skipped.push({ name: state.name, reason: `png 不存在：${entry.png}` });
      continue;
    }
    const viewportDir = join(outDir, viewport.name);
    mkdirSync(viewportDir, { recursive: true });
    const pngOut = join(viewportDir, `${state.name}.png`);
    copyFileSync(entry.png, pngOut);

    let runtime = null;
    if (metricsDir) {
      const candidate = join(metricsDir, viewport.name, `${state.name}.json`);
      if (existsSync(candidate)) runtime = readJson(candidate);
    }

    const meta = {
      schemaVersion: 1,
      generatedBy: "scripts/pixel-diff/baseline-from-index.mjs",
      generatedAt: new Date().toISOString(),
      state: {
        name: state.name,
        path: state.path || null,
        url: state.path ? `${String(plan.baseUrl || "").replace(/\/+$/, "")}${state.path}` : null,
      },
      viewport: { width: viewport.width, height: viewport.height, devicePixelRatio: 1 },
      baseline: {
        indexId: entry.id,
        route: entry.route,
        source: entry.source || null,
        capturedAt: entry.capturedAt || null,
        png: entry.png,
        // 已知局限：这张 PNG 是 Windows 本机 Chrome 抓的，不在 pixel-env 镜像内，
        // 字体/抗锯齿与当前侧不同（README §10.1）；索引也没有运行时 DOM metrics。
        capturedInPixelEnv: false,
        metricsSource: runtime ? "replay-archived-dom" : "unavailable",
      },
      // 只有 replay 提供时才带 metrics；否则 null（compare.mjs 会把 DOM 判为不可比）。
      metrics: runtime ? runtime.metrics : null,
      capture: runtime ? runtime.capture || null : null,
      browser: runtime ? runtime.browser || null : null,
    };
    writeFileSync(join(viewportDir, `${state.name}.json`), `${JSON.stringify(meta, null, 2)}\n`, "utf8");
    written.push({ name: state.name, png: pngOut, metrics: Boolean(runtime) });
  }
  return { written, skipped, viewport };
}

function main() {
  const args = parseArgs(process.argv.slice(2), SPEC);
  if (helpRequested(args)) {
    process.stdout.write(USAGE);
    return 0;
  }
  const planPath = getString(args, "plan", null);
  const outDir = getString(args, "out", null);
  if (!planPath || !outDir) throw new Error("缺少 --plan / --out（用 --help 查看用法）");
  const indexPath = getString(args, "index", "docs/biomni-parity/REFERENCE-INDEX.json");
  const metricsDir = getString(args, "metrics", null);
  const { written, skipped } = buildBaseline({ planPath, outDir, indexPath, metricsDir });
  process.stdout.write(`基线：写入 ${written.length} 个 state（带运行时 metrics ${written.filter((item) => item.metrics).length} 个）\n`);
  for (const item of skipped) process.stdout.write(`  跳过 ${item.name}：${item.reason}\n`);
  return 0;
}

if (process.argv[1]?.endsWith("baseline-from-index.mjs")) {
  process.exitCode = main();
}
