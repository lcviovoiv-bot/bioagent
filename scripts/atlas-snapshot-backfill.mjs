#!/usr/bin/env node
/**
 * 图谱详情快照补录管线（待命版）—— 上游数据到手后一键落盘。
 *
 * 输入：ASK.md 回传的 JSONL，每行 `{app, kind, param, value}`（value 为查询结果文本）。
 * 混合交付文件分别用 --app atlas 和 --app mjff 处理。也支持旧格式 `{gene, sql?, profile}`。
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

import { createReadStream, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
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

const manifestIndex = new Map();
for (const row of JSON.parse(readFileSync(MANIFEST, "utf8"))) {
  manifestIndex.set(`${row.app}:${row.kind}:${row.param.toLowerCase()}`, row);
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
  const delivery = "value" in raw || "param" in raw;
  const param = delivery ? raw.param : raw.gene;
  const gene = typeof param === "string" ? param.trim() : "";
  if (!gene) return { ok: false, reason: "missing-gene" };
  if (delivery && raw.app !== app) return { ok: false, reason: "app-mismatch" };

  // 1) 信封（若给了信封就必须完全合格；给了裸载荷则跳过这一步）
  let payload = raw.profile;
  let value;
  if (delivery) {
    if (typeof raw.value !== "string") return { ok: false, reason: "missing-result-text" };
    try {
      value = raw.value;
      payload = JSON.parse(value);
    } catch {
      return { ok: false, reason: "bad-result-json" };
    }
  } else if (isPlainObject(payload) && ("columns" in payload || "row_count" in payload)) {
    payload = unpackEnvelope(raw.profile);
    if (!payload) return { ok: false, reason: "bad-envelope" };
    value = raw.profile.rows[0][raw.profile.columns[0]];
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
  if (delivery && raw.kind !== kind) failures.push("kind-mismatch");

  // 3) 顶层分区必须**恰好**是契约集合（多一个少一个都不收）
  const required = app === "mjff" ? MJFF_PROFILE_KEYS : kind === "dashboard" ? ATLAS_DASHBOARD_KEYS : ATLAS_PROFILE_KEYS;
  const keys = Object.keys(payload);
  const missing = required.filter((k) => !keys.includes(k));
  const extra = keys.filter((k) => !required.includes(k));
  if (missing.length) failures.push(`missing-partitions:${missing.join("|")}`);
  if (extra.length) failures.push(`unexpected-keys:${extra.join("|")}`);

  // 4) target 字段深度（dashboard 载荷没有顶层 target，改查 rows 非空）
  if (kind === "dashboard") {
    const disease = payload.disease;
    const slug = disease?.dashboard_profile_parameter ?? disease?.profile_parameter ?? disease?.code;
    if (typeof slug !== "string" || slug.toLowerCase() !== gene.toLowerCase()) failures.push("disease-mismatch");
    if (!Array.isArray(payload.rows) || payload.rows.length === 0) failures.push("empty-dashboard-rows");
    if (!Array.isArray(payload.metrics) || payload.metrics.length === 0) failures.push("empty-metrics");
    if (!Array.isArray(payload.diseases) || payload.diseases.length === 0) failures.push("empty-diseases");
  } else {
    if (!isPlainObject(payload.target)) {
      failures.push("missing-target");
    } else {
      const targetFields = Object.keys(payload.target).length;
      if (targetFields < 50) failures.push(`target-fields:${targetFields}<50`);
      if (app === "atlas" && (!Array.isArray(payload.profiles) || payload.profiles.length === 0)) failures.push("empty-profiles");
      const symbol = payload.target.gene_symbol;
      if (typeof symbol !== "string" || symbol.toUpperCase() !== gene.toUpperCase()) failures.push("gene-mismatch");
      if (app === "mjff") {
        const uri = payload.target.profile_source_uri;
        if (typeof uri !== "string" || uri.split("/").pop().replace(/\.html$/, "") !== gene) failures.push("profile-source-mismatch");
      }
    }
  }

  // 5) SQL 对得上（给了 sql 就必须与模板复原结果一致；没给就用模板复原）
  const canonical = sqlFor(app, kind, gene);
  if (typeof raw.sql === "string" && normalizeAppSql(raw.sql) !== normalizeAppSql(canonical)) {
    failures.push("sql-mismatch");
  }

  if (failures.length) return { ok: false, reason: failures.join(" + ") };
  return { ok: true, kind, value: value ?? JSON.stringify(payload), sql: canonical, gene };
}

/**
 * 缺口清单判定。返回 null 表示这是清单里登记的真缺口；否则返回拒绝原因。
 * 与结构校验分开：清单外的行可能是「已录制」的对照样本（B7），只有落盘侧
 * 能区分「已录制」和「来历不明」，所以这里只做判定，不做拒绝。
 */
export function manifestVerdict(app, kind, gene, canonical) {
  const norm = normalizeAppSql(canonical);
  const hit = manifestIndex.get(`${app}:${kind}:${gene.toLowerCase()}`);
  if (!hit || hit.param !== gene) return "not-in-manifest";
  if (hit.len !== norm.length || hit.hash !== fnv1a32(norm)) {
    return `manifest-key-mismatch:${norm.length}/${fnv1a32(norm)}`;
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * 写入
 * ------------------------------------------------------------------ */

class BackfillError extends Error {
  constructor(code, message, path) {
    super(message);
    this.name = "BackfillError";
    this.code = code;
    if (path) this.path = path;
  }
}

function atlasAlreadyPresent(root, sql, kind) {
  const indexPath = join(root, "app-query-index.json");
  if (!existsSync(indexPath)) {
    throw new BackfillError("snapshot_index_missing", `缺索引，拒绝写入: ${indexPath}`, indexPath);
  }
  const normalized = normalizeAppSql(sql);
  const hash = fnv1a32(normalized);
  const index = JSON.parse(readFileSync(indexPath, "utf8"));
  const entry = index.files.find((f) => f.hash === hash && f.len === normalized.length && f.kind === kind);
  return entry ? { status: "already-present", path: entry.path } : null;
}

/** MJFF 单文件追加：按归一化 SQL 去重，原子写。 */
function appendArchived(root, sql, value) {
  const file = join(root, "app-query-data.json");
  const list = JSON.parse(readFileSync(file, "utf8"));
  const want = normalizeAppSql(sql);
  const existing = list.find((e) => normalizeAppSql(e.sql || "") === want);
  if (existing) return { status: "already-present", path: "app-query-data.json" };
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

try {
  /** 某条查询是否已在落盘侧存在（索引命中 / 单文件归档命中）。 */
  function alreadyRecorded(root, kind, gene, sql) {
    if (APP === "atlas") return !!atlasAlreadyPresent(root, sql, kind);
    if (archivedKeys) return archivedKeys.has(normalizeAppSql(sql));
    return JSON.parse(readFileSync(join(root, "app-query-data.json"), "utf8")).some(
      (entry) => normalizeAppSql(entry.sql || "") === normalizeAppSql(sql),
    );
  }

  const stats = { accepted: 0, rejected: 0, alreadyRecorded: 0, otherApp: 0, skipped: 0, written: 0 };
  const rejectReasons = new Map();
  let lineNo = 0;

  const root = ROOT || join(REPO, "public/bioagent-apps", APP);
  if (!existsSync(root)) throw new BackfillError("root_missing", `根目录不存在: ${root}`, root);
  const writer = APPLY
    ? await import(pathToFileURL(join(REPO, "scripts/atlas-add-target.ts")).href)
    : null;
  const archivedKeys = !APPLY && APP === "mjff"
    ? new Set(JSON.parse(readFileSync(join(root, "app-query-data.json"), "utf8")).map((e) => normalizeAppSql(e.sql)))
    : null;
  const seen = new Set();

  // readline 必须在所有 await（writer 的动态 import 约 1s、mjff 归档读取）之后才建立：
  // createInterface 一旦建立就开始消费输入流，早于消费者到达的整行会被直接丢弃——
  // --apply 时表现为「静默少行、exit 0」，文件被读空则退化成 unsettled top-level await（exit 13）。
  const lines = createInterface({ input: createReadStream(INPUT, { encoding: "utf8" }), crlfDelay: Infinity });

  for await (const line of lines) {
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
    if (raw?.app === "target-atlas") raw.app = "atlas";
    if (["atlas", "mjff"].includes(raw?.app) && raw.app !== APP) {
      stats.otherApp += 1;
      continue;
    }
    const verdict = validateRow(APP, raw);
    if (!verdict.ok) {
      stats.rejected += 1;
      rejectReasons.set(verdict.reason, (rejectReasons.get(verdict.reason) || 0) + 1);
      if (hasFlag("verbose")) console.error(`[reject] line ${lineNo} ${raw?.param ?? raw?.gene ?? "?"}: ${verdict.reason}`);
      continue;
    }
    const { kind, gene, sql, value } = verdict;
    const key = `${kind}:${gene}`;
    if (seen.has(key)) {
      stats.skipped += 1;
      continue;
    }
    seen.add(key);

    // 缺口清单之外的行分两种：已录制的对照样本（不写、不算失败）和来历不明的查询（拒绝）。
    const manifestGap = manifestVerdict(APP, kind, gene, sql);
    if (manifestGap) {
      if (alreadyRecorded(root, kind, gene, sql)) {
        stats.alreadyRecorded += 1;
        if (hasFlag("verbose")) console.error(`[already-recorded] line ${lineNo} ${gene}: 已在落盘侧存在，跳过`);
        continue;
      }
      stats.rejected += 1;
      rejectReasons.set(manifestGap, (rejectReasons.get(manifestGap) || 0) + 1);
      if (hasFlag("verbose")) console.error(`[reject] line ${lineNo} ${gene}: ${manifestGap}`);
      continue;
    }

    stats.accepted += 1;
    if (!APPLY) {
      if (alreadyRecorded(root, kind, gene, sql)) stats.skipped += 1;
      continue;
    }
    let result;
    if (APP === "atlas") {
      const column = kind === "dashboard" ? "json_build_object" : "coalesce";
      const profile = { columns: [column], rows: [{ [column]: value }], row_count: 1, truncated: false };
      result = writer.addTarget({ root, sql, profile, kind });
    } else {
      result = writer.withSnapshotWriteLock(root, () => appendArchived(root, sql, value));
    }
    if (result.status === "added") stats.written += 1;
    else stats.skipped += 1;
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
  // alreadyRecorded 不是失败：对照样本重复回传是预期行为；只有真拒绝才置非零退出码。
  if (stats.rejected) process.exitCode = 1;
} catch (error) {
  // 循环内任何异常都必须带 code + message 落到 stderr，否则 --apply 只剩一段
  // 无结构堆栈（或退化成 unsettled top-level await 的 exit 13），排障只能靠猜。
  const payload = {
    ok: false,
    code: typeof error?.code === "string" ? error.code : "backfill_failed",
    message: error instanceof Error ? error.message : String(error),
    ...(typeof error?.path === "string" ? { path: error.path } : {}),
  };
  console.error(JSON.stringify(payload));
  process.exitCode = typeof error?.code === "string" ? 3 : 1;
}
