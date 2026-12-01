#!/usr/bin/env node
/**
 * CI runner contract: every workflow must run on the GCP self-hosted runners.
 *
 * Why a gate instead of a convention: self-hosted labels are silent. A workflow
 * that drifts back to `ubuntu-latest` still passes on a fork and still queues
 * forever on a private repo with no minutes, and the symptom shows up as a
 * check that never starts rather than a check that fails.
 *
 * Accepted form (labels are order-insensitive, spaces around commas optional):
 *   runs-on: [self-hosted, Linux, X64, gcp-build]
 *   runs-on:
 *     - self-hosted
 *     - Linux
 *     - X64
 *     - gcp-build
 *
 * Everything else fails: hosted labels (`*-latest`), `windows*`, `macos*`,
 * expressions (they hide the label behind a matrix), and any self-hosted label
 * set that is missing one of the four labels above.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const WORKFLOW_DIR = ".github/workflows";
const REQUIRED = ["self-hosted", "linux", "x64", "gcp-build"];
const HOSTED = /(^|[^-\w])(ubuntu|windows|macos)-(latest|\d)/i;

function listWorkflows() {
  return readdirSync(WORKFLOW_DIR)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort();
}

/** Expands `runs-on:` into { line, labels } records; handles inline and block form. */
function runsOnRecords(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^(\s*)runs-on:\s*(.*)$/.exec(lines[i]);
    if (!match) continue;
    const indent = match[1].length;
    const inline = match[2].replace(/\s+#.*$/, "").trim();
    if (inline) {
      out.push({ line: i + 1, raw: inline, labels: parseInline(inline) });
      continue;
    }
    // Block form: following lines that are more indented and start with "- ".
    const labels = [];
    let j = i + 1;
    for (; j < lines.length; j += 1) {
      const item = /^(\s*)-\s*(.+)$/.exec(lines[j]);
      if (!item || item[1].length <= indent) break;
      labels.push(item[2].replace(/\s+#.*$/, "").trim());
    }
    out.push({ line: i + 1, raw: lines.slice(i, j).join(" "), labels });
    i = j - 1;
  }
  return out;
}

function parseInline(raw) {
  if (raw.startsWith("[")) {
    return raw
      .replace(/^\[/, "")
      .replace(/\]$/, "")
      .split(",")
      .map((x) => x.trim().replace(/^['"]|['"]$/g, ""))
      .filter(Boolean);
  }
  if (raw.startsWith("${{")) return [raw];
  return [raw.replace(/^['"]|['"]$/g, "")];
}

const problems = [];
let checked = 0;

for (const file of listWorkflows()) {
  const path = join(WORKFLOW_DIR, file);
  const text = readFileSync(path, "utf8");
  for (const rec of runsOnRecords(text)) {
    checked += 1;
    const where = `${path}:${rec.line}`;
    const labels = rec.labels.map((l) => l.toLowerCase());
    if (rec.labels.some((l) => l.includes("${{"))) {
      problems.push(`${where} 表达式形式无法核验标签：${rec.raw.trim()}`);
      continue;
    }
    if (labels.some((l) => HOSTED.test(l))) {
      problems.push(`${where} 用了 GitHub 托管机：${rec.raw.trim()}`);
      continue;
    }
    const missing = REQUIRED.filter((want) => !labels.includes(want));
    if (missing.length) {
      problems.push(`${where} 缺标签 ${missing.join("/")}：${rec.raw.trim()}`);
    }
  }
}

if (checked === 0) {
  console.error("check-ci-runners: 没找到任何 runs-on（工作流目录读错？）");
  process.exit(2);
}

if (problems.length) {
  console.error(`check-ci-runners: ${problems.length} 处不符合「CI 只跑 GCP 自托管机」`);
  for (const p of problems) console.error(`  - ${p}`);
  console.error(
    "\n标准写法：runs-on: [self-hosted, Linux, X64, gcp-build]\n" +
      "机器：biomni-a1 / biomni-a1-2 / biomni-a1-3（GCP asia-east1-c，label gcp-build）",
  );
  process.exit(1);
}

console.log(`check-ci-runners: ok — ${checked} 处 runs-on 全部指向 gcp-build`);
