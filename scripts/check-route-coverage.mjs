#!/usr/bin/env node
// 只读校验：上游端点覆盖账本（docs/biomni-parity/route-coverage.json）
//
// 零依赖，仅用 Node 内置模块。做三件事：
//   1) 结构自洽：每条字段齐全、分类合法、absence/covered 的 ours 约束成立、path 不重复；
//   2) 计数自洽：逐条分类计数必须与账本头部/文档声明的四数一致；
//   3) 路径可解析：ours 里形如 `src/app/api/.../route.ts GET,POST` 的引用必须真实存在，
//      且所列 HTTP 方法在该文件里确有 export。自然语言描述（非该形态）整条跳过。
//
// 用法：node scripts/check-route-coverage.mjs
// 退出码：0 = 全部通过；1 = 有违规。
// 本脚本不写入任何文件，也不修改账本。

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LEDGER = join(ROOT, "docs/biomni-parity/route-coverage.json");
const API_ROOT = join(ROOT, "src/app/api");
const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const STATUSES = new Set(["covered", "partial", "absent", "internal"]);
const OURS_RE = /^(?<file>src\/app\/api\/[^\s]+?route\.ts)\s+(?<methods>[A-Z,|\s]+)$/;

const errors = [];
const warnings = [];
const fail = (msg) => errors.push(msg);

function walkRoutes(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkRoutes(p, out);
    else if (name === "route.ts") out.push(p);
  }
  return out;
}

function exportedMethods(file) {
  const src = readFileSync(file, "utf8");
  const found = new Set();
  for (const m of src.matchAll(
    /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\(/g,
  ))
    found.add(m[1]);
  for (const m of src.matchAll(
    /export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*[:=]/g,
  ))
    found.add(m[1]);
  for (const m of src.matchAll(/\bas\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b\s*[,}]/g))
    found.add(m[1]);
  return found;
}

// ---- 读取账本 -------------------------------------------------------------
let raw;
try {
  raw = JSON.parse(readFileSync(LEDGER, "utf8"));
} catch (err) {
  console.error(`FAIL 无法解析 ${relative(ROOT, LEDGER)}: ${err.message}`);
  process.exit(1);
}

// 兼容两种形状：纯数组（当前），或 {summary|counts, entries|items}。
let entries;
let declared = null;
if (Array.isArray(raw)) {
  entries = raw;
} else if (raw && typeof raw === "object") {
  entries = raw.entries || raw.items;
  declared = raw.summary || raw.counts || null;
  if (!Array.isArray(entries)) {
    console.error("FAIL 账本既不是数组，也没有 entries/items 数组");
    process.exit(1);
  }
} else {
  console.error("FAIL 账本顶层类型非法");
  process.exit(1);
}

// ---- 路由全集 -------------------------------------------------------------
const routeMethods = new Map();
for (const abs of walkRoutes(API_ROOT)) {
  routeMethods.set(relative(ROOT, abs).split(sep).join("/"), exportedMethods(abs));
}

// ---- 逐条校验 -------------------------------------------------------------
const counts = { covered: 0, partial: 0, absent: 0, internal: 0 };
const seenPaths = new Map();
let oursTotal = 0;
let oursParsed = 0;
let oursSkipped = 0;

entries.forEach((e, i) => {
  const at = `#${i + 1} ${e && e.path ? e.path : "<无 path>"}`;
  if (!e || typeof e !== "object") return fail(`${at}: 条目不是对象`);

  // 字段齐全
  if (typeof e.path !== "string" || !e.path.trim()) fail(`${at}: path 缺失或非字符串`);
  if (typeof e.count !== "number" || !Number.isFinite(e.count)) fail(`${at}: count 缺失或非数字`);
  if (typeof e.note !== "string" || !e.note.trim()) fail(`${at}: note 缺失或为空`);
  if (!Array.isArray(e.ours)) fail(`${at}: ours 缺失或不是数组`);
  if (!STATUSES.has(e.status)) fail(`${at}: status 非法（${String(e.status)}）`);
  else counts[e.status]++;

  if (seenPaths.has(e.path)) fail(`${at}: path 重复（另见 #${seenPaths.get(e.path) + 1}）`);
  else seenPaths.set(e.path, i);

  const ours = Array.isArray(e.ours) ? e.ours : [];

  // 分类与 ours 的约束（口径见 ROUTE-COVERAGE-20261125.md 第一节）
  if (e.status === "covered" && ours.length === 0)
    fail(`${at}: covered 但 ours 为空（partial 才允许空 ours + note 写能力落点）`);
  if (e.status === "absent" && ours.length > 0)
    fail(`${at}: absent 但 ours 非空`);
  if (e.status === "internal" && ours.length > 0)
    fail(`${at}: internal 但 ours 非空（我方自建面不回填上游族）`);

  for (const item of ours) {
    oursTotal++;
    const trimmed = String(item).trim();
    const m = OURS_RE.exec(trimmed);
    if (!m) {
      // 自然语言描述：合法，跳过路径校验，但要能看出来
      oursSkipped++;
      warnings.push(`${at}: ours 条目非「路径 + 方法」形态，已跳过校验：${trimmed.slice(0, 60)}`);
      continue;
    }
    oursParsed++;
    const file = m.groups.file;
    const methods = m.groups.methods
      .split(/[,|]/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (methods.length === 0) {
      fail(`${at}: ours 条目没有方法：${trimmed}`);
      continue;
    }
    const exported = routeMethods.get(file);
    if (!exported) {
      fail(`${at}: ours 指向的文件不存在：${file}`);
      continue;
    }
    for (const method of methods) {
      if (!HTTP_METHODS.has(method)) fail(`${at}: 非法 HTTP 方法 ${method}（${file}）`);
      else if (!exported.has(method)) fail(`${at}: ${file} 并未导出 ${method}`);
    }
  }
});

// ---- 与头部/文档声明的四数对齐 -------------------------------------------
function fmt(c) {
  return `covered=${c.covered} partial=${c.partial} absent=${c.absent} internal=${c.internal}`;
}

if (declared) {
  for (const k of STATUSES) {
    if (k === "covered" || k === "partial" || k === "absent" || k === "internal") {
      if (typeof declared[k] === "number" && declared[k] !== counts[k])
        fail(`头部汇总 ${k}=${declared[k]} 与逐条计数 ${counts[k]} 不一致`);
    }
  }
} else {
  // 纯数组账本没有内嵌汇总，改为核对同目录两份报告里的声明值。
  const docs = [
    "docs/biomni-parity/ROUTE-COVERAGE-20261125.md",
    "docs/biomni-parity/ROUTE-COVERAGE-ANNOTATION-20261127.md",
  ];
  let crossChecked = 0;
  for (const rel of docs) {
    let text;
    try {
      text = readFileSync(join(ROOT, rel), "utf8");
    } catch {
      warnings.push(`未找到 ${rel}，跳过四数交叉核对`);
      continue;
    }
    const inline = text.match(
      /covered\s+(\d+)\s*\/\s*partial\s+(\d+)\s*\/\s*absent\s+(\d+)\s*\/\s*internal\s+(\d+)/,
    );
    const table = text.match(
      /\|\s*covered\s*\|\s*partial\s*\|\s*absent\s*\|\s*internal\s*\|[\s\S]{0,200}?\n\|\s*-+[^\n]*\n\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|/,
    );
    const nums = inline
      ? inline.slice(1, 5).map(Number)
      : table
        ? table.slice(1, 5).map(Number)
        : null;
    if (!nums) {
      warnings.push(`${rel}: 未识别到四数声明，跳过核对`);
      continue;
    }
    crossChecked++;
    const want = { covered: nums[0], partial: nums[1], absent: nums[2], internal: nums[3] };
    for (const k of STATUSES) {
      if (want[k] !== counts[k])
        fail(`${rel} 声明 ${k}=${want[k]}，与逐条计数 ${counts[k]} 不一致`);
    }
  }
  if (crossChecked === 0) warnings.push("没有任何可交叉核对的四数声明");
}

// ---- 输出 -----------------------------------------------------------------
console.log("route-coverage 只读校验");
console.log(`  账本            : ${relative(ROOT, LEDGER)}（${entries.length} 条）`);
console.log(`  route.ts 文件数 : ${routeMethods.size}`);
console.log(`  四数            : ${fmt(counts)}（合计 ${entries.length}）`);
console.log(
  `  ours 条目       : ${oursTotal}（可解析 ${oursParsed} / 自然语言跳过 ${oursSkipped}）`,
);

if (warnings.length) {
  console.log(`\n警告 ${warnings.length} 条：`);
  for (const w of warnings) console.log(`  - ${w}`);
}

if (errors.length) {
  console.log(`\n失败 ${errors.length} 条：`);
  for (const e of errors) console.log(`  ✗ ${e}`);
  console.log(`\nFAIL 结构/路径校验未通过`);
  process.exit(1);
}

console.log(`\nPASS 结构、四数、路径与方法导出均一致`);
process.exit(0);
