#!/usr/bin/env node
/**
 * 生成「图谱详情快照缺口」的完整只读查询清单（2408 条）。
 *
 * 缺口清单 `docs/biomni-parity/evidence-20261124/gap-manifest-lite.json` 里每条只有
 * `{app, kind, param, len, hash}`；本脚本用**已录制的同模板快照**把参数替换成精确 SQL，
 * 再把 `len/hash` 与清单逐条对账——对不上就丢弃并计数，绝不产出"看起来对"的 SQL。
 *
 * 产物（默认写到 --out 目录，不入库）：
 *   worklist.jsonl  每行 {app, kind, param, len, hash, sql}  → 交给 atlas-snapshot-backfill.mjs
 *   worklist.sql    同样内容的人类可读版（一条一段，带注释头）
 *   worklist-stats.json  {total, verified, mismatched, sqlBytes}
 *
 * 用法：
 *   npx tsx scripts/atlas-snapshot-worklist.mjs --out E:/tmp/atlas-worklist
 *
 * 注意：这里只**生成查询**，不连任何数据库、不写入 public/bioagent-apps/**。
 * 真正取数需要上游授权导出的行（见 docs/biomni-parity/GRAPH-SNAPSHOT-BACKFILL-20261124.md §7/§10）。
 */

import fs from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..");

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--")
    ? process.argv[i + 1]
    : fallback;
}

const OUT_DIR = resolve(arg("out", process.cwd()));
const MANIFEST = resolve(
  arg("manifest", join(REPO, "docs/biomni-parity/evidence-20261124/gap-manifest-lite.json")),
);

const { fnv1a32, normalizeAppSql } = await import(
  pathToFileURL(join(REPO, "src/lib/atlas/fingerprint.ts")).href
);

const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));

/** 三份已录制快照提供 SQL 模板：atlas dashboard / atlas target / mjff target。 */
const templates = {
  atlasDashboard: JSON.parse(
    fs.readFileSync(join(REPO, "public/bioagent-apps/atlas/d/ad-5d5af6f5.json"), "utf8"),
  )[0].sql,
  atlasTarget: JSON.parse(
    fs.readFileSync(join(REPO, "public/bioagent-apps/atlas/p/APP-4cd6c7d3.json"), "utf8"),
  )[0].sql,
  mjff: JSON.parse(
    fs.readFileSync(join(REPO, "public/bioagent-apps/mjff/app-query-data.json"), "utf8"),
  )[1].sql,
};

const q = (s) => `'${String(s).replaceAll("'", "''")}'`;

function buildSql(row) {
  if (row.app === "mjff") return templates.mjff.replaceAll(q("TMEM175"), q(row.param));
  if (row.kind === "dashboard") return templates.atlasDashboard.replaceAll(q("ad"), q(row.param));
  return templates.atlasTarget.replaceAll(q("APP"), q(row.param));
}

const out = [];
let mismatched = 0;
let bytes = 0;

for (const row of manifest) {
  const sql = buildSql(row);
  const norm = normalizeAppSql(sql);
  if (norm.length !== row.len || fnv1a32(norm) !== row.hash) {
    mismatched += 1;
    continue;
  }
  bytes += Buffer.byteLength(sql, "utf8");
  out.push({ app: row.app, kind: row.kind, param: row.param, len: row.len, hash: row.hash, sql });
}

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(
  join(OUT_DIR, "worklist.jsonl"),
  out.map((x) => JSON.stringify(x)).join("\n") + "\n",
  "utf8",
);
fs.writeFileSync(
  join(OUT_DIR, "worklist.sql"),
  "-- 图谱详情快照缺口只读查询（参数已替换）。仅用于对上游授权数据取值，不含任何写操作。\n" +
    out
      .map((x) => `-- ${x.app}/${x.kind}/${x.param} len=${x.len} hash=${x.hash}\n${x.sql}`)
      .join("\n") +
    "\n",
  "utf8",
);

const stats = { total: manifest.length, verified: out.length, mismatched, sqlBytes: bytes };
fs.writeFileSync(join(OUT_DIR, "worklist-stats.json"), `${JSON.stringify(stats, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ outDir: OUT_DIR, ...stats }));
if (mismatched) {
  console.error(`[worklist] ${mismatched} 条复原 SQL 与清单 len/hash 不符，已丢弃`);
  process.exitCode = 1;
}
