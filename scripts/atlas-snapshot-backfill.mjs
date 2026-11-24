#!/usr/bin/env node
/**
 * 图谱详情快照补录管线（待命版）—— 上游数据到手后一键落盘。
 *
 * 输入：JSONL，每行 `{ gene, sql?, profile }`。
 *   - `profile` 可以是落盘信封 `{columns,rows,row_count,truncated}`，也可以是已解析的载荷对象。
 *   - `sql` 可省略：本脚本会用仓库里已录制的同模板快照复原精确 SQL（并与缺口清单的
 *     len/hash 对照），所以 2408 条查询键都已可校验，不会把 A 基因的载荷配给 B 基因。
 *
 * 用法：
 *   npx tsx scripts/atlas-snapshot-backfill.mjs --app atlas --input rows.jsonl        # 默认 dry-run
 *   npx tsx scripts/atlas-snapshot-backfill.mjs --app atlas --input rows.jsonl --apply # 真写
 *   （`--root <app静态根>` 默认 public/bioagent-apps/<atlas|mjff>；`--manifest` 默认本仓 evidence 清单）
 *
 * 默认 dry-run：只校验、只计数，绝不落盘。`--apply` 才写。
 * atlas 走仓库已有的 `scripts/atlas-add-target.ts`（幂等 + 回读校验 fp）；
 * mjff 走本文件的 `appendArchived`（单文件无索引，按归一化 SQL 去重后追加）。
 *
 * 底线：任何一条不满足信封/分区/字段完整性 → 计 `rejected`，绝不写盘。
 * 宁可 0 份，也不要一份"看起来正常但静默缺证据"的假快照。
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

/* ------------------------------------------------------------------ *
 * 契约常量（从已录制的真实快照反推，不是猜的）
 * ------------------------------------------------------------------ */

/** atlas target profile 的 18 个顶层分区（APP/PSEN1 实测一致）。 */
export const ATLAS_PROFILE_KEYS = Object.freeze([
  "assets", "target", "trials", "artwork", "diseases", "genetics", "profiles", "citations",
  "expression", "annotations", "competition", "gene_burden", "publications", "expression_summary",
  "clinical_candidates", "competition_attempt", "competition_reviewed", "competition_landscape",
]);

/** atlas disease dashboard 的 10 个顶层键（ad 实测）。 */
export const ATLAS_DASHBOARD_KEYS = Object.freeze([
  "disease", "scoring_policy", "scored_metric_count", "diseases", "metrics",
  "rows", "genetic_assessments", "annotations", "representative_assets", "target_page_genes",
]);

/** mjff target profile 的 6 个顶层键（TMEM175 实测；MJFF 不是 18 分区那套）。 */
export const MJFF_PROFILE_KEYS = Object.freeze([
  "target", "target_profile", "genetic_results", "expression_results",
  "publication_evidence", "therapeutic_programs",
]);

const PARTIAL_MARKERS = ["_partial", "_source", "_poc", "_stub", "_placeholder"];

/* ------------------------------------------------------------------ *
 * 参数
 * ------------------------------------------------------------------ */

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")
    ? process.argv[i + 1]
    : fallback;
}
const hasFlag = (name) => process.argv.includes(`--${name}`);

const APP = arg("app");
const INPUT = arg("input");
const REPO = resolve(arg("repo", join(HERE, "..")));
const ROOT = arg("root");
const APPLY = hasFlag("apply");
const MANIFEST = arg("manifest", join(REPO, "docs/biomni-parity/evidence-20261124/gap-manifest-lite.json"));

if (!APP || !["atlas", "mjff"].includes(APP)) {
  console.error("用法: --app atlas|mjff --input <rows.jsonl> [--repo <dir>] [--root <dir>] [--apply] [--manifest <json>]");
  process.exit(2);
}
if (!INPUT || !existsSync(INPUT)) {
  console.error(`[backfill] 输入不存在: ${INPUT}`);
  process.exit(2);
}

/* ------------------------------------------------------------------ *
 * 指纹：直接复用仓库实现，避免第二套算法漂移
 * ------------------------------------------------------------------ */

const { fnv1a32, normalizeAppSql } = await import(
  pathToFileURL(join(REPO, "src/lib/atlas/fingerprint.ts")).href
);

/* ------------------------------------------------------------------ *
 * 精确 SQL 复原：用同模板的已录制快照替换字面量
 * ------------------------------------------------------------------ */

function quoted(name) {
  return `'${String(name).replaceAll("'", "''")}'`;
}

function templateSql(app, kind) {
  if (app === "atlas") {
    if (kind === "dashboard") {
      return { file: join(REPO, "public/bioagent-apps/atlas/d/ad-5d5af6f5.json"), literal: "ad" };
    }
    return { file: join(REPO, "public/bioagent-apps/atlas/p/APP-4cd6c7d3.json"), literal: "APP" };
  }
  return { file: join(REPO, "public/bioagent-apps/mjff/app-query-data.json"), literal: "TMEM175" };
}

const templateCache = new Map();
function recordedSql(app, kind) {
  const key = `${app}:${kind}`;
  if (!templateCache.has(key)) {
    const { file, literal } = templateSql(app, kind);
    const json = JSON.parse(readFileSync(file, "utf8"));
    const entry = kind === "dashboard" ? json[0] : app === "mjff" ? json[1] : json[0];
    if (!entry || typeof entry.sql !== "string") throw new Error(`模板快照缺 sql: ${file}`);
    templateCache.set(key, { sql: entry.sql, literal });
  }
  return templateCache.get(key);
}

/** 用模板复原某个 gene/slug 应发的精确 SQL。 */
export function sqlFor(app, kind, param) {
  const { sql, literal } = recordedSql(app, kind);
  return sql.replaceAll(quoted(literal), quoted(param));
}

// 缺口清单（可选）：用来二次核对复原出的 len/hash 是否与真实缺口一致。
let manifestIndex = null;
try {
  if (existsSync(MANIFEST)) {
    manifestIndex = new Map();
    for (const row of JSON.parse(readFileSync(MANIFEST, "utf8"))) {
      manifestIndex.set(`${row.app}:${row.kind}:${String(row.param).toLowerCase()}`, row);
    }
  }
} catch {
  manifestIndex = null;
}

/* ------------------------------------------------------------------ *
 * 校验
 * ------------------------------------------------------------------ */

const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** 复刻 bundle `ry()`：rows/columns 各 1，单键，值为字符串。返回解析后的载荷或 null。 */
export function unpackEnvelope(value) {
  if (!isPlainObject(value)) return null;
  const { columns, rows, row_count, truncated } = value;
  if (!Array.isArray(columns) || columns.length !== 1) return null;
  if (!Array.isArray(rows) || rows.length !== 1) return null;
  if (row_count !== 1) return null;
  if (truncated === true) return null;
  const row = rows[0];
  if (!isPlainObject(row) || Object.keys(row).length !== 1) return null;
  const only = Object.keys(row)[0];
  if (only !== columns[0]) return null;
  if (typeof row[only] !== "string") return null;
  try {
    const parsed = JSON.parse(row[only]);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function detectKind(app, payload) {
  if (app === "mjff") return "target";
  if (payload && ATLAS_DASHBOARD_KEYS.every((k) => k in payload) && "scoring_policy" in payload) {
    return "dashboard";
  }
  return "target";
}

/** 返回 {ok:true, kind, payload} 或 {ok:false, reason}。 */
export function validateRow(app, raw) {
  if (!isPlainObject(raw)) return { ok: false, reason: "not-object" };
  const gene = typeof raw.gene === "string" ? raw.gene.trim() : "";
  if (!gene) return { ok: false, reason: "missing-gene" };

  // 1) 信封（若给了信封就必须完全合格；给了裸载荷则跳过这一步）
  const looksEnvelope = isPlainObject(raw.profile) && ("rows" in raw.profile || "columns" in raw.profile);
  let payload = raw.profile;
  if (looksEnvelope) {
    payload = unpackEnvelope(raw.profile);
    if (!payload) return { ok: false, reason: "bad-envelope" };
  }
  if (!isPlainObject(payload)) return { ok: false, reason: "not-object-payload" };

  // 收集**全部**失败点再一次性报出：只报第一条会把"6/50 字段"藏在"_partial 标记"后面，
  // 让人误以为去掉标记就能过。
  const failures = [];

  // 2) 拒绝任何"部分/占位"标记
  for (const marker of PARTIAL_MARKERS) {
    if (marker in payload) failures.push(`partial-marker:${marker}`);
  }

  const kind = detectKind(app, payload);

  // 3) 顶层分区必须**恰好**是契约集合（多一个少一个都不收）
  const required = app === "mjff" ? MJFF_PROFILE_KEYS : kind === "dashboard" ? ATLAS_DASHBOARD_KEYS : ATLAS_PROFILE_KEYS;
  const keys = Object.keys(payload);
  const missing = required.filter((k) => !keys.includes(k));
  const extra = keys.filter((k) => !required.includes(k));
  if (missing.length) failures.push(`missing-partitions:${missing.join("|")}`);
  if (extra.length) failures.push(`unexpected-keys:${extra.join("|")}`);

  // 4) target 字段深度（dashboard 载荷没有顶层 target，改查 rows 非空）
  if (kind === "dashboard") {
    if (!Array.isArray(payload.rows) || payload.rows.length === 0) failures.push("empty-dashboard-rows");
    if (!Array.isArray(payload.metrics) || payload.metrics.length === 0) failures.push("empty-metrics");
    if (!Array.isArray(payload.diseases) || payload.diseases.length === 0) failures.push("empty-diseases");
  } else {
    if (!isPlainObject(payload.target)) {
      failures.push("missing-target");
    } else {
      const targetFields = Object.keys(payload.target).length;
      if (targetFields < 50) failures.push(`target-fields:${targetFields}<50`);
      if (app === "atlas") {
        if (!Array.isArray(payload.profiles) || payload.profiles.length === 0) failures.push("empty-profiles");
        // 靶点必须对得上：防错配
        const sym = payload.target.gene_symbol;
        if (typeof sym === "string" && sym.toUpperCase() !== gene.toUpperCase()) {
          failures.push(`gene-mismatch:${sym}!=${gene}`);
        }
      }
    }
  }

  // 5) SQL 对得上（给了 sql 就必须与模板复原结果一致；没给就用模板复原）
  const canonical = sqlFor(app, kind, gene);
  if (typeof raw.sql === "string" && normalizeAppSql(raw.sql) !== normalizeAppSql(canonical)) {
    failures.push("sql-mismatch");
  }

  // 6) 与缺口清单核对（存在清单时）：复原出的查询键必须真是缺口，且不是已录
  if (manifestIndex) {
    const norm = normalizeAppSql(canonical);
    const hit = manifestIndex.get(`${app}:${kind}:${gene.toLowerCase()}`);
    if (!hit) failures.push("not-in-manifest");
    else if (hit.len !== norm.length || hit.hash !== fnv1a32(norm)) {
      failures.push(`manifest-key-mismatch:${norm.length}/${fnv1a32(norm)}`);
    }
  }

  if (failures.length) return { ok: false, reason: failures.join(" + ") };
  return { ok: true, kind, payload, sql: canonical, gene };
}

/* ------------------------------------------------------------------ *
 * 写入
 * ------------------------------------------------------------------ */

function atlasAlreadyPresent(root, sql) {
  const indexPath = join(root, "app-query-index.json");
  if (!existsSync(indexPath)) throw new Error(`缺索引，拒绝写入: ${indexPath}`);
  const hash = fnv1a32(normalizeAppSql(sql));
  const index = JSON.parse(readFileSync(indexPath, "utf8"));
  const entry = index.files.find((f) => f.hash === hash && f.kind === "target");
  return entry ? { status: "already-present", path: entry.path } : null;
}

/** MJFF 单文件追加：按归一化 SQL 去重，原子写。 */
function appendArchived(root, sql, payload) {
  const file = join(root, "app-query-data.json");
  const list = JSON.parse(readFileSync(file, "utf8"));
  const want = normalizeAppSql(sql);
  const existing = list.find((e) => normalizeAppSql(e.sql || "") === want);
  if (existing) return { status: "already-present", path: "app-query-data.json" };
  const value = JSON.stringify(payload);
  list.push({
    sql,
    data: { columns: ["coalesce"], rows: [{ coalesce: value }], row_count: 1, truncated: false },
  });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(list)}\n`, "utf8");
  const back = JSON.parse(readFileSync(tmp, "utf8"));
  if (back.length !== list.length) throw new Error("回读条数不一致，拒绝落盘");
  renameSync(tmp, file);
  return { status: "added", path: "app-query-data.json" };
}

/* ------------------------------------------------------------------ *
 * 主流程
 * ------------------------------------------------------------------ */

const lines = readFileSync(INPUT, "utf8").split(/\r?\n/);
const stats = { accepted: 0, rejected: 0, skipped: 0, written: 0 };
const rejectReasons = new Map();
const accepted = [];
let lineNo = 0;

for (const line of lines) {
  lineNo += 1;
  const text = line.trim();
  if (!text) continue;
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    stats.rejected += 1;
    rejectReasons.set("bad-json", (rejectReasons.get("bad-json") || 0) + 1);
    continue;
  }
  const verdict = validateRow(APP, raw);
  if (!verdict.ok) {
    stats.rejected += 1;
    rejectReasons.set(verdict.reason, (rejectReasons.get(verdict.reason) || 0) + 1);
    if (hasFlag("verbose")) console.error(`[reject] line ${lineNo} ${raw?.gene ?? "?"}: ${verdict.reason}`);
    continue;
  }
  stats.accepted += 1;
  accepted.push({ ...verdict, lineNo });
}

const root = ROOT || (APP === "atlas"
  ? join(REPO, "public/bioagent-apps/atlas")
  : join(REPO, "public/bioagent-apps/mjff"));

if (!APPLY) {
  // dry-run 也要能说清"真跑会写几份、几份已存在"，但一个字节都不落盘。
  for (const row of accepted) {
    if (APP === "atlas") {
      if (existsSync(join(root, "app-query-index.json")) && atlasAlreadyPresent(root, row.sql)) stats.skipped += 1;
    } else {
      const list = JSON.parse(readFileSync(join(root, "app-query-data.json"), "utf8"));
      const want = normalizeAppSql(row.sql);
      if (list.some((e) => normalizeAppSql(e.sql || "") === want)) stats.skipped += 1;
    }
  }
} else {
  if (!existsSync(root)) throw new Error(`写入根目录不存在: ${root}`);
  const addTargetMod = APP === "atlas"
    ? await import(pathToFileURL(join(REPO, "scripts/atlas-add-target.ts")).href)
    : null;
  for (const row of accepted) {
    if (APP === "atlas") {
      const envelope = {
        columns: ["coalesce"],
        rows: [{ coalesce: JSON.stringify(row.payload) }],
        row_count: 1,
        truncated: false,
      };
      const result = addTargetMod.addTarget({ root, sql: row.sql, profile: envelope });
      if (result.status === "added") stats.written += 1;
      else stats.skipped += 1;
    } else {
      const result = appendArchived(root, row.sql, row.payload);
      if (result.status === "added") stats.written += 1;
      else stats.skipped += 1;
    }
  }
}

const report = {
  app: APP,
  mode: APPLY ? "apply" : "dry-run",
  root,
  input: INPUT,
  ...stats,
  rejectReasons: Object.fromEntries([...rejectReasons].sort((a, b) => b[1] - a[1])),
};
console.log(JSON.stringify(report, null, 2));
