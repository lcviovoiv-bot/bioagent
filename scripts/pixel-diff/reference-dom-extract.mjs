#!/usr/bin/env node
/**
 * 从归档的 Biomni HTML 提取「参照侧」DOM 文本与静态控件清单。
 *
 * 为什么需要它：`docs/biomni-parity/REFERENCE-INDEX.json` 的 captured 条目只有
 * PNG + 归档 HTML，没有运行时 DOM metrics（见 pixel-env/README.md §10.1）。
 * 本脚本不伪造运行时指标：它只做**静态**提取（jsdom textContent + 元素计数），
 * 用来回答「参照页面上有哪些文案/控件、当前页面缺了哪些」，不参与 compare.mjs
 * 的 PASS/FAIL 判定。
 *
 * 用法：
 *   node scripts/pixel-diff/reference-dom-extract.mjs --html <archived.html> [--out <json>]
 *        [--selector "h1,h2"] [--text-out <txt>]
 *
 * 输出：{ source, method, textLength, text, staticControlCounts, staticControlTotal,
 *        headings, tabs, controls[] }
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { JSDOM } from "jsdom";
import { parseArgs, getString, helpRequested } from "./lib/args.mjs";

const SPEC = {
  html: { type: "string" },
  out: { type: "string" },
  "text-out": { type: "string" },
  help: { type: "boolean" },
  h: { type: "boolean" },
};

const USAGE = `从归档 Biomni HTML 提取参照侧 DOM 文本与静态控件清单

用法：
  node scripts/pixel-diff/reference-dom-extract.mjs --html <archived.html> [--out <json>]

选项：
  --html <path>       归档 HTML（例如 _ui_capture/pages/pipelines.html）
  --out <path>        输出 JSON，默认标准输出
  --text-out <path>   额外写出归一化文本（便于 diff）
  --help              显示帮助
`;

export const CONTROL_SELECTORS = [
  "button",
  "a[href]",
  "input",
  "textarea",
  "select",
  "[role=tab]",
  "[role=menuitem]",
  "[role=menuitemcheckbox]",
  "[role=checkbox]",
  "[role=radio]",
  "[role=switch]",
];

/** 与 scripts/pixel-diff/lib/metrics.mjs 的归一化口径保持一致。 */
export function normalizeText(text) {
  return String(text || "")
    .normalize("NFC")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractReferenceDom(html, { source = null } = {}) {
  const dom = new JSDOM(html, { runScripts: "outside-only" });
  const doc = dom.window.document;
  // 脚本和样式不参与可见文本；归档 HTML 里的 <style> 是 sonner 的内联样式。
  doc.querySelectorAll("script,style,noscript,template").forEach((el) => el.remove());

  const text = normalizeText(doc.body ? doc.body.textContent : "");
  const counts = {};
  const controls = [];
  const seen = new Set();
  for (const selector of CONTROL_SELECTORS) {
    let count = 0;
    for (const element of doc.querySelectorAll(selector)) {
      if (seen.has(element)) continue;
      seen.add(element);
      count += 1;
      controls.push({
        tag: element.tagName.toLowerCase(),
        role: element.getAttribute("role"),
        type: element.getAttribute("type"),
        ariaLabel: element.getAttribute("aria-label"),
        title: element.getAttribute("title"),
        text: normalizeText(element.textContent).slice(0, 120),
        testId: element.getAttribute("data-testid"),
      });
    }
    counts[selector] = count;
  }

  return {
    source,
    method:
      "jsdom textContent + static interactive-element count (no CSS visibility filter); " +
      "approximation only — not the runtime metrics that compare.mjs requires",
    textLength: text.length,
    text,
    staticControlCounts: counts,
    staticControlTotal: seen.size,
    headings: [...doc.querySelectorAll("h1,h2,h3,h4,h5")]
      .map((element) => normalizeText(element.textContent))
      .filter(Boolean),
    tabs: [...doc.querySelectorAll("[role=tab]")]
      .map((element) => normalizeText(element.textContent))
      .filter(Boolean),
    controls,
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2), SPEC);
  if (helpRequested(args)) {
    process.stdout.write(USAGE);
    return 0;
  }
  const htmlPath = getString(args, "html", null);
  if (!htmlPath) throw new Error("缺少 --html（用 --help 查看用法）");
  const html = readFileSync(htmlPath, "utf8");
  const result = extractReferenceDom(html, { source: htmlPath });
  const outPath = getString(args, "out", null);
  const json = `${JSON.stringify(result, null, 2)}\n`;
  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, json, "utf8");
    process.stdout.write(
      `参照 DOM：${outPath} 文本 ${result.textLength} 字符，静态控件 ${result.staticControlTotal} 个（近似，不参与判定）\n`,
    );
  } else {
    process.stdout.write(json);
  }
  const textOut = getString(args, "text-out", null);
  if (textOut) {
    mkdirSync(dirname(textOut), { recursive: true });
    writeFileSync(textOut, `${result.text}\n`, "utf8");
  }
  return 0;
}

if (process.argv[1]?.endsWith("reference-dom-extract.mjs")) {
  process.exitCode = main();
}
