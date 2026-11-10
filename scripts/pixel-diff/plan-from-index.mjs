#!/usr/bin/env node
/**
 * 从 REFERENCE-INDEX.json 生成像素抓取计划（plan.json）。
 *
 * 只取 `confidence=captured` 的条目（有真实截图/抓包 DOM 的状态）。
 * - 路由是 `blob:` 的 iframe 状态无法用 URL 导航（归 B7），排除并在 meta 里注明；
 * - 路由含 `REDACTED`（分享链接 secret）无法重建，排除并注明；
 * - 其余按 `route` 作为 state.path，state.name 由条目 id 规范化得到。
 *
 * 用法：
 *   node scripts/pixel-diff/plan-from-index.mjs --out plan.json [--meta plan.meta.json]
 *        [--base-url http://host.docker.internal:43127] [--index docs/biomni-parity/REFERENCE-INDEX.json]
 *        [--viewport 1680x1050] [--check]
 *
 * 输出是 scripts/pixel-diff/lib/plan.mjs 认可的计划格式；`--check` 用同一套校验函数验证。
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs, getString, getList, getBoolean, helpRequested } from "./lib/args.mjs";
import { validatePlan, PlanValidationError } from "./lib/plan.mjs";

const SPEC = {
  index: { type: "string" },
  out: { type: "string" },
  meta: { type: "string" },
  "base-url": { type: "string" },
  viewport: { type: "list" },
  overrides: { type: "string" },
  check: { type: "boolean" },
  help: { type: "boolean" },
  h: { type: "boolean" },
};

const USAGE = `从参照索引生成抓取计划

用法：
  node scripts/pixel-diff/plan-from-index.mjs --out plan.json [选项]

选项：
  --index <path>     参照索引，默认 docs/biomni-parity/REFERENCE-INDEX.json
  --out <path>       计划输出路径（必填）
  --meta <path>      额外写出条目映射（默认 <out 去掉 .json>.meta.json）
  --base-url <url>   计划 baseUrl，默认 http://host.docker.internal:43127
  --viewport <spec>  只保留该视口的条目（1680x1050），可重复；默认全部
  --overrides <path> 逐状态补充 actions / maskSelectors（索引不记录交互动作）
  --check            生成后再用 lib/plan.mjs 的校验函数验证一次
  --help             显示帮助
`;

const STATE_NAME_SAFE = /[^a-z0-9._-]+/g;

export function stateNameFromId(id) {
  const lowered = String(id || "").toLowerCase();
  const safe = lowered.replace(STATE_NAME_SAFE, "-").replace(/^-+|-+$/g, "");
  const trimmed = safe.replace(/-{2,}/g, "-");
  return /^[a-z0-9]/.test(trimmed) ? trimmed : `s-${trimmed}`;
}

function parseViewportSpec(spec) {
  const match = /^(\d+)x(\d+)$/.exec(String(spec).trim());
  if (!match) throw new Error(`视口格式错误：${spec}（应为 1680x1050）`);
  return { name: `desktop-${match[1]}x${match[2]}`, width: Number(match[1]), height: Number(match[2]), mobile: false };
}

export function buildPlan(rawIndex, { baseUrl = "http://host.docker.internal:43127", viewports = null, overrides = null } = {}) {
  const entries = Array.isArray(rawIndex && rawIndex.entries) ? rawIndex.entries : [];
  const captured = entries.filter((entry) => entry && entry.confidence === "captured");

  const excluded = [];
  const kept = [];
  const seen = new Set();
  for (const entry of captured) {
    const route = typeof entry.route === "string" ? entry.route.trim() : "";
    if (!route) {
      excluded.push({ id: entry.id, reason: "缺少 route" });
      continue;
    }
    if (route.startsWith("blob:")) {
      excluded.push({ id: entry.id, route, reason: "blob: iframe 状态无法按 URL 导航（B7 负责）" });
      continue;
    }
    if (/REDACTED/i.test(route)) {
      excluded.push({ id: entry.id, route, reason: "route 含 REDACTED（分享链接 secret 不可得）" });
      continue;
    }
    if (!route.startsWith("/")) {
      excluded.push({ id: entry.id, route, reason: "route 不是站内相对路径" });
      continue;
    }
    if (!entry.png) {
      excluded.push({ id: entry.id, route, reason: "索引没有 png 基线" });
      continue;
    }
    const viewport = entry.viewport || "";
    if (viewports && viewports.length && !viewports.includes(viewport)) continue;
    const name = stateNameFromId(entry.id);
    if (seen.has(name)) {
      excluded.push({ id: entry.id, route, reason: `state 名冲突：${name}` });
      continue;
    }
    seen.add(name);
    kept.push({ entry, name });
  }

  const viewportList = [];
  const viewportNames = new Set();
  for (const { entry } of kept) {
    const spec = typeof entry.viewport === "string" ? entry.viewport : "";
    if (!spec) continue;
    const viewport = parseViewportSpec(spec);
    if (viewportNames.has(viewport.name)) continue;
    viewportNames.add(viewport.name);
    viewportList.push(viewport);
  }
  if (!viewportList.length) {
    viewportList.push({ name: "desktop-1680x1050", width: 1680, height: 1050, mobile: false });
  }

  const plan = {
    schemaVersion: 1,
    name: "biomni-reference-index-captured",
    baseUrl,
    viewports: viewportList,
    states: kept.map(({ entry, name }) => {
      const override = (overrides && overrides.states && overrides.states[name]) || {};
      return {
        name,
        path: entry.route,
        waitMs: override.waitMs ?? 2500,
        maskSelectors: Array.isArray(override.maskSelectors) ? override.maskSelectors : [],
        actions: Array.isArray(override.actions) ? override.actions : [],
      };
    }),
  };

  const meta = {
    schemaVersion: 1,
    generatedBy: "scripts/pixel-diff/plan-from-index.mjs",
    generatedAt: new Date().toISOString(),
    index: {
      entriesCount: entries.length,
      capturedCount: captured.length,
      generatedStates: kept.length,
      excludedCount: excluded.length,
    },
    states: kept.map(({ entry, name }) => {
      const override = (overrides && overrides.states && overrides.states[name]) || {};
      return {
        name,
        id: entry.id,
        route: entry.route,
        viewport: entry.viewport || null,
        png: entry.png,
        dom: entry.dom || null,
        capturedAt: entry.capturedAt || null,
        source: entry.source || null,
        // 索引不记录打开弹窗/菜单的操作，因此默认 action 为空：只有「路由默认态」的
        // 参照截图可直接判定，其余状态需要 --overrides 里补充已核实的 selector。
        actionsRecorded: Array.isArray(override.actions) && override.actions.length > 0,
        actionsSource: Array.isArray(override.actions) && override.actions.length ? "action-overrides" : null,
      };
    }),
    excluded,
  };

  return { plan, meta };
}

function main() {
  const args = parseArgs(process.argv.slice(2), SPEC);
  if (helpRequested(args)) {
    process.stdout.write(USAGE);
    return 0;
  }
  const out = getString(args, "out", null);
  if (!out) throw new Error("缺少 --out（用 --help 查看用法）");
  const indexPath = getString(args, "index", "docs/biomni-parity/REFERENCE-INDEX.json");
  const baseUrl = getString(args, "base-url", "http://host.docker.internal:43127");
  const viewportSpecs = getList(args, "viewport");
  const viewports = viewportSpecs.length ? viewportSpecs.map((spec) => String(spec).trim()) : null;
  const overridesPath = getString(args, "overrides", null);
  const overrides = overridesPath ? JSON.parse(readFileSync(overridesPath, "utf8")) : null;

  const rawIndex = JSON.parse(readFileSync(indexPath, "utf8"));
  const { plan, meta } = buildPlan(rawIndex, { baseUrl, viewports, overrides });

  if (getBoolean(args, "check", false)) {
    try {
      validatePlan(plan, { baseUrl });
    } catch (error) {
      if (error instanceof PlanValidationError) {
        process.stderr.write(`计划校验失败：\n- ${error.issues.join("\n- ")}\n`);
        return 2;
      }
      throw error;
    }
  }

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(plan, null, 2)}\n`, "utf8");
  const metaPath = getString(args, "meta", out.replace(/\.json$/, "") + ".meta.json");
  mkdirSync(dirname(metaPath), { recursive: true });
  writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`, "utf8");

  process.stdout.write(
    `计划：${plan.states.length} 个 state（索引 captured ${meta.index.capturedCount} 条，排除 ${meta.index.excludedCount} 条）\n` +
      `  plan: ${out}\n  meta: ${metaPath}\n`,
  );
  for (const item of meta.excluded) {
    process.stdout.write(`  排除 ${item.id}：${item.reason}\n`);
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("plan-from-index.mjs")) {
  process.exitCode = main();
}
