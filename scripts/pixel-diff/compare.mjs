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

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, appendFileSync } from "node:fs";
import { dirname, join, basename } from "node:path";
import { parseArgs, getString, getNumber, getBoolean, getList, helpRequested } from "./lib/args.mjs";
import { comparePngFiles, DEFAULT_MAX_DIFF_PCT, DEFAULT_PIXEL_THRESHOLD } from "./lib/diff.mjs";

// 跨环境不可归因的固定原因串：state 判定要靠它把「不可比」从「真失败」里分出来。
const ENV_INCOMPARABLE =
  "捕获环境不可比：基线未记录 platform/userAgent（归档 PNG 没有运行时元数据），残差无法区分字体栅格化与真实差异";
import { compareMetrics } from "./lib/metrics.mjs";

const SPEC = {
  baseline: { type: "string" },
  current: { type: "string" },
  out: { type: "string" },
  markdown: { type: "string" },
  "diffs-dir": { type: "string" },
  regions: { type: "string" },
  threshold: { type: "number" },
  "channel-mode": { type: "string" },
  "max-pct": { type: "number" },
  "loose-controls": { type: "boolean" },
  "strict-forms": { type: "boolean" },
  "allow-env-mismatch": { type: "boolean" },
  "allow-extra": { type: "boolean" },
  state: { type: "list" },
  note: { type: "list" },
  "append-md": { type: "string" },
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
  --regions <path>         区域归因配置（rail/sidebar/header/… 的矩形），只报告不判定
  --threshold <n>          单像素差异阈值，默认 ${DEFAULT_PIXEL_THRESHOLD}（sum RGB 口径）
  --channel-mode <sum|max> 默认 sum
  --max-pct <n>            像素差通过线，默认 ${DEFAULT_MAX_DIFF_PCT}（手册 §4.3）
  --loose-controls         只比控件总数，不比分类数量
  --strict-forms           表单值不一致也判 FAIL
  --allow-env-mismatch     环境不一致只告警，不判 FAIL
  --allow-extra            当前侧多出的 state 只告警，不判 FAIL
  --state <name>           只比较指定 state，可重复
  --note <text>            运行说明，写进报告「运行说明」一节，可重复
  --append-md <path>       追加人工归因分析到 Markdown 报告末尾（不参与判定）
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
  const unknown = [];
  const baselineEnv = (baseline.metrics && baseline.metrics.env) || {};
  const currentEnv = (current.metrics && current.metrics.env) || {};
  // 归档基线（REFERENCE-INDEX 的 png）没有运行时捕获元数据：缺失的字段是「未知」，
  // 不是「不一致」。把它当作 FAIL 会让所有归档基线永远失败，当作一致又是不诚实的，
  // 所以单独收集成 warning，并在报告的 knownLimitations 里说明。
  for (const field of ["timezone", "locale", "devicePixelRatio", "innerWidth", "innerHeight", "platform", "userAgent"]) {
    const a = baselineEnv[field];
    const b = currentEnv[field];
    if (a === undefined) {
      unknown.push(`${field}=${JSON.stringify(b)}（基线未记录）`);
      continue;
    }
    if (a !== b) diffs.push(`${field}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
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
  if (!baselineBrowser) {
    unknown.push(`browser=${JSON.stringify(currentBrowser)}（基线未记录）`);
  } else if (baselineBrowser !== currentBrowser) {
    diffs.push(`browser: ${baselineBrowser} ≠ ${currentBrowser}`);
  }
  // 只有两侧都记录了渲染环境，像素差才可归因。归档基线是 Windows 截图，没有运行时
  // 元数据；拿它和 Linux 渲染比对，残差主要是字体栅格化差异，不是产品差异。这种情况
  // 记为「不可比」（inconclusive），既不判 PASS 也不判 FAIL —— 用 CSS 滤镜去凑分
  // 只会把残差藏起来，不会让两侧真的在同一环境里。
  const comparable = Boolean(
    baselineEnv.platform && baselineEnv.userAgent && currentEnv.platform && currentEnv.userAgent,
  );
  const result = { ok: diffs.length === 0, diffs, comparable };
  if (unknown.length) result.unknown = unknown;
  return result;
}

function ensureParent(path) {
  mkdirSync(dirname(path), { recursive: true });
}

/** capture.mjs 写的捕获汇总（浏览器版本、成功/失败、警告）；不存在时返回 null。 */
function readCaptureSummary(root) {
  const path = join(root, "capture-summary.json");
  if (!existsSync(path)) return null;
  const summary = readJson(path);
  return {
    generatedAt: summary.generatedAt || null,
    browser: summary.browser || null,
    viewport: summary.viewport || null,
    tool: summary.tool || null,
    versions: summary.versions || null,
    states: Array.isArray(summary.states) ? summary.states : undefined,
  };
}

/**
 * 区域差异：把整页划成人工标注的矩形（rail/sidebar/header/tabs/…），统计每块
 * 的差异像素占比与占全部差异像素的份额。只用于归因，不参与 PASS/FAIL 判定。
 *
 * regions 文件格式：
 *   { "schemaVersion": 1,
 *     "default": [{ "name": "rail", "x": 0, "y": 0, "width": 60, "height": 1050 }],
 *     "states": { "pipelines.tab-pipelines": [ ... ] } }
 * state 级配置优先，缺失时用 default。
 */
function loadRegions(path) {
  if (!path) return null;
  if (!existsSync(path)) throw new Error(`区域配置不存在：${path}`);
  const raw = readJson(path);
  return raw;
}

function regionsFor(regionConfig, state) {
  if (!regionConfig) return null;
  if (regionConfig.states && Array.isArray(regionConfig.states[state])) return regionConfig.states[state];
  if (Array.isArray(regionConfig.default)) return regionConfig.default;
  return null;
}

function regionStats(mask, width, height, regions, changedPixels) {
  const stats = [];
  for (const region of regions) {
    const x0 = Math.max(0, Math.min(width, Math.round(Number(region.x) || 0)));
    const y0 = Math.max(0, Math.min(height, Math.round(Number(region.y) || 0)));
    const x1 = Math.max(x0, Math.min(width, Math.round(x0 + (Number(region.width) || 0))));
    const y1 = Math.max(y0, Math.min(height, Math.round(y0 + (Number(region.height) || 0))));
    const area = (x1 - x0) * (y1 - y0);
    let changed = 0;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        if (mask[y * width + x] === 1) changed += 1;
      }
    }
    stats.push({
      name: String(region.name || `region-${stats.length}`),
      rect: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
      area,
      changedPixels: changed,
      diffPct: area ? Math.round((changed / area) * 10000) / 100 : 0,
      shareOfChanged: changedPixels ? Math.round((changed / changedPixels) * 10000) / 100 : 0,
    });
  }
  return stats;
}

function buildMarkdown(report) {
  const lines = [];
  lines.push("# 像素 + DOM 对比报告");
  lines.push("");
  lines.push(`- 生成时间：${report.generatedAt}`);
  lines.push(`- 基线目录：\`${report.baselineRoot}\``);
  lines.push(`- 当前目录：\`${report.currentRoot}\``);
  lines.push(`- 判定阈值：像素差 ≤ ${report.thresholds.maxDiffPct}%；单像素阈值 ${report.thresholds.pixelThreshold.value}（${report.thresholds.pixelThreshold.channelMode}）`);
  lines.push(
    `- 判定：**${report.verdict === "pass" ? "PASS" : report.verdict === "inconclusive" ? "INCONCLUSIVE（跨环境，不可归因）" : "FAIL"}**（${report.summary.passed}/${report.summary.total} 个 state 通过${report.summary.inconclusive ? `，${report.summary.inconclusive} 个不可判定` : ""}）`,
  );
  lines.push("");
  lines.push("| 视口 | 状态 | 像素差 % | DOM 文本 | 控件 | 环境 | 判定 |");
  lines.push("|---|---|---:|---|---|---|---|");
  for (const state of report.states) {
    const pixel = state.pixel ? `${state.pixel.diffPct}` : "—";
    const text = state.dom
      ? state.dom.available === false
        ? "不可用"
        : state.dom.text.pass
          ? "一致"
          : "不一致"
      : "—";
    const controls = state.dom
      ? state.dom.available === false
        ? "不可用"
        : state.dom.controls.pass
          ? "一致"
          : `不一致（${state.dom.controls.baselineTotal}→${state.dom.controls.currentTotal}）`
      : "—";
    const env = state.env ? (state.env.ok ? "一致" : "不一致") : "—";
    lines.push(
      `| ${state.viewport} | ${state.state} | ${pixel} | ${text} | ${controls} | ${env} | ${state.pass ? "PASS" : state.inconclusive ? "INCONCLUSIVE" : "FAIL"} |`,
    );
  }
  lines.push("");
  lines.push("## 捕获环境");
  lines.push("");
  const currentBrowser = report.environment && report.environment.currentBrowser;
  const baselineBrowser = report.environment && report.environment.baselineBrowser;
  lines.push(`- 当前侧浏览器：${currentBrowser ? currentBrowser.product || currentBrowser.userAgent || JSON.stringify(currentBrowser) : "未记录"}`);
  lines.push(`- 基线侧浏览器：${baselineBrowser ? baselineBrowser.product || baselineBrowser.userAgent || JSON.stringify(baselineBrowser) : "未记录（归档 PNG）"}`);
  const summary = report.environment && report.environment.captureSummary && report.environment.captureSummary.current;
  if (summary) {
    if (summary.browser) {
      const product = summary.browser.product || summary.browser.userAgent || JSON.stringify(summary.browser);
      lines.push(`- 当前侧 capture-summary 浏览器：${product}`);
    }
    if (summary.versions) lines.push(`- 镜像版本：\`${JSON.stringify(summary.versions)}\``);
  }
  lines.push("");
  if (report.notes && report.notes.length) {
    lines.push("## 运行说明");
    lines.push("");
    for (const note of report.notes) lines.push(`- ${note}`);
    lines.push("");
  }
  const missingMetrics = report.states.filter((state) => state.dom && state.dom.available === false).length;
  if (missingMetrics) {
    lines.push("## 基线 DOM 指标不可用");
    lines.push("");
    lines.push(
      `- ${missingMetrics}/${report.states.length} 个 state 的基线只有归档 PNG（\`REFERENCE-INDEX.json\`），没有运行时 DOM metrics。`,
    );
    lines.push("- 这些 state 的 DOM 文本/控件判定不可用，按「两项必须同时满足」一律计为 FAIL；像素差仍然有效。");
    lines.push("- 补 DOM 基线的方法见 `docs/biomni-parity/pixel-env/README.md` §7/§10，不要在报告里伪造数字。");
    lines.push("");
  }
  const regionStates = report.states.filter((state) => state.pixel && Array.isArray(state.pixel.regions));
  if (regionStates.length) {
    lines.push("## 差异分布（区域归因，只报告不判定）");
    lines.push("");
    lines.push("每块给出「该区域内差异像素占比」和「占全页差异像素的份额」，用来区分布局/颜色/字体/数据缺口。");
    lines.push("");
    for (const state of regionStates) {
      lines.push(`### ${state.viewport}/${state.state}（全页 ${state.pixel.diffPct}%）`);
      lines.push("");
      lines.push("| 区域 | 矩形 x,y,w,h | 区域差异 % | 占全部差异 |");
      lines.push("|---|---|---:|---:|");
      for (const region of state.pixel.regions) {
        lines.push(
          `| ${region.name} | ${region.rect.x},${region.rect.y},${region.rect.width},${region.rect.height} | ${region.diffPct} | ${region.shareOfChanged}% |`,
        );
      }
      lines.push("");
    }
  }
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
  if (state.env) parts.push(`环境 ${state.env.ok ? "一致" : state.env.comparable === false ? "不可比" : "不一致"}`);
  const status = state.pass ? "PASS" : state.inconclusive ? "INCONCLUSIVE" : "FAIL";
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
  const regionsPath = getString(args, "regions", null);
  const regionConfig = loadRegions(regionsPath);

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
      const stateRegions = regionsFor(regionConfig, key.state);
      if (stateRegions) {
        pixel.regions = regionStats(mask, pixel.width, pixel.height, stateRegions, pixel.changedPixels);
      }
      if (!pixel.pass) reasons.push(`像素差 ${pixel.diffPct}% > ${pixel.maxPct}%`);
    } catch (error) {
      reasons.push(`像素比较失败：${error.message}`);
    }

    try {
      if (!baselineMeta.metrics) {
        // 归档基线（索引里的 png）只有截图，没有运行时 metrics：DOM 判定不可用，
        // 不把它算成「比较错误」（退出码 2），但按要求「两项必须同时满足」判 FAIL。
        dom = { available: false, pass: false };
        reasons.push("基线没有运行时 DOM 指标（索引只有 PNG），DOM 文本/控件判定不可用");
      } else {
        dom = compareMetrics(baselineMeta.metrics, currentMeta.metrics, {
          strictControls: options.strictControls,
          strictForms: options.strictForms,
        });
        if (!dom.pass) reasons.push(...dom.reasons);
      }
    } catch (error) {
      reasons.push(`DOM 比较失败：${error.message}`);
      errors.push({ label, error: error.message });
    }

    env = compareEnv(baselineMeta, currentMeta);
    const envIncomparable = env.comparable === false;
    if (envIncomparable) {
      reasons.push(ENV_INCOMPARABLE);
    }
    if (!env.ok) {
      const message = `捕获环境不一致：${env.diffs.join("；")}`;
      if (options.allowEnvMismatch) env.warnings = [message];
      else reasons.push(message);
    }
    if (env.unknown && env.unknown.length) {
      env.notes = [`基线未记录：${env.unknown.join("；")}`];
    }

    const hardReasons = reasons.filter((reason) => reason !== ENV_INCOMPARABLE);
    states.push({
      viewport: key.viewport,
      state: key.state,
      url: baselineMeta.state ? baselineMeta.state.url : null,
      pass: hardReasons.length === 0 && !envIncomparable,
      inconclusive: envIncomparable && hardReasons.length === 0,
      reasons,
      hardReasons,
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
  const inconclusive = states.filter((state) => state.inconclusive).length;
  const failed = states.length - passed - inconclusive;
  // pass > fail > inconclusive：有真实失败就报失败；只有跨环境不可归因时才报不可判定，
  // 不把它混进 PASS，也不混进 FAIL。
  const verdict =
    states.length === 0 || failed > 0 ? "fail" : inconclusive > 0 ? "inconclusive" : "pass";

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
    notes: getList(args, "note"),
    regionsFile: regionsPath || null,
    environment: {
      baselineBrowser: baselineKeys.length ? readJson(baselineKeys[0].json).browser || null : null,
      currentBrowser: currentKeys.length ? readJson(currentKeys[0].json).browser || null : null,
      captureSummary: {
        baseline: readCaptureSummary(baselineRoot),
        current: readCaptureSummary(currentRoot),
      },
    },
    states,
    unexpected: options.allowExtra ? unexpected : [],
    summary: {
      total: states.length,
      passed,
      failed,
      inconclusive,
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
    // 人工归因分析（可选）：追加到报告末尾，便于把「为什么差」和机器判定放在一份文件里。
    // 分析正文不参与 PASS/FAIL，也不伪造指标。
    const appendPath = getString(args, "append-md", null);
    if (appendPath) {
      if (!existsSync(appendPath)) throw new Error(`--append-md 文件不存在：${appendPath}`);
      const appended = readFileSync(appendPath, "utf8").trimEnd();
      appendFileSync(markdownPath, `\n\n---\n\n${appended}\n`, "utf8");
    }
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
  return verdict === "pass" ? 0 : verdict === "inconclusive" ? 2 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    logError(`ERROR: ${error && error.stack ? error.stack : error}`);
    process.exitCode = 2;
  });
