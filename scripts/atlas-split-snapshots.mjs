// Split the recorded Atlas query snapshot into per-purpose files and write the
// lookup index the parent bridge uses.
//
//   node scripts/atlas-split-snapshots.mjs           # write
//   node scripts/atlas-split-snapshots.mjs --check   # verify the committed files
//
// Input (kept in place as the rollback copy until step 2 lands):
//   public/bioagent-apps/atlas/app-query-data.json
// Output:
//   public/bioagent-apps/atlas/d/<disease>-<fp8>.json  dashboard block, first screen
//   public/bioagent-apps/atlas/p/<GENE>-<fp8>.json     target profile block, on demand
//   public/bioagent-apps/atlas/app-query-index.json    query -> file map (no SQL, ~0.5 KB)
//
// <fp8> is fnv1a32 of the file's exact bytes. The name therefore describes the
// content: a freshly recorded block lands on a new URL, so a stale CDN/browser
// copy of the old block can never be served as the new one. The index carries the
// same fingerprint; the browser re-computes it after download and falls back to
// the archived file when it does not match (see app-bridge.ts). Write mode also
// deletes shards left over from earlier fingerprints so the folder cannot grow.
//
// Two drift gates, both fatal:
//   - a committed shard or the index differs from what this script builds from
//     app-query-data.json (someone edited one side only);
//   - app-query-data.json is newer than every shard (the recording was refreshed
//     without regenerating the split).
//
// normalizeAppSql() and fnv1a32() MUST stay byte-identical to the browser copies in
// src/components/workbench/biomni/atlas/app-bridge.ts; tests/atlas-app-split.test.ts
// rebuilds the index from the recorded snapshots and fails if they drift.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

const ROOT = join(process.cwd(), "public", "bioagent-apps", "atlas");
const SOURCE = join(ROOT, "app-query-data.json");
const INDEX_PATH = join(ROOT, "app-query-index.json");
const SHARD_DIRS = ["d", "p"];

const check = process.argv.includes("--check");

if (check) {
  // --check rebuilds the index from app-query-data.json, so any entry added by
  // scripts/atlas-snapshot-backfill.mjs (which writes index + shard directly) is
  // judged STALE/ORPHAN by design. Say so up front instead of letting a healthy
  // backfill read as a broken repo.
  console.error(
    "提示：刚跑过回填（scripts/atlas-snapshot-backfill.mjs --apply）时，本检查预期失败——" +
      "索引会比 app-query-data.json 多出补录条目，被判 STALE/ORPHAN。" +
      "回填后请改用 `node --import tsx scripts/atlas-snapshot-backfill.mjs --app <atlas|mjff> --input <同一批 rows.jsonl> --apply` 复核幂等性（应 written=0）；" +
      "--check 只在 app-query-data.json 仍是唯一数据源时才可当门禁。",
  );
}

const normalizeAppSql = (sql) => sql.replace(/\s+/g, " ").trim().toLowerCase();

const fnv1a32 = (text) => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
};

const DASHBOARD_SLUG = /=lower\('([a-z0-9_-]+)'\)/g;
const TARGET_GENE = /upper\(\s*t\.gene_symbol\s*\)\s*=\s*upper\('([^']+)'\)/gi;

function classify(record, ordinal) {
  if (!record || typeof record.sql !== "string") throw new Error(`record[${ordinal}] has no sql`);
  const data = record.data;
  if (!data || !Array.isArray(data.columns) || !Array.isArray(data.rows) || data.rows.length !== 1) {
    throw new Error(`record[${ordinal}] is not a one-row query response`);
  }

  const genes = [...record.sql.matchAll(TARGET_GENE)].map((match) => match[1]);
  if (genes.length === 1) {
    const gene = genes[0];
    if (!/^[A-Za-z0-9._-]{1,32}$/.test(gene)) throw new Error(`record[${ordinal}] gene ${gene} is not a safe filename`);
    return { kind: "target", dir: "p", stem: gene };
  }

  const slugs = [...record.sql.matchAll(DASHBOARD_SLUG)].map((match) => match[1]);
  if (slugs.length === 1) {
    return { kind: "dashboard", dir: "d", stem: slugs[0] };
  }

  throw new Error(`record[${ordinal}] is neither a dashboard query nor a single-target query`);
}

const records = JSON.parse(readFileSync(SOURCE, "utf8"));
if (!Array.isArray(records)) throw new Error("app-query-data.json must be an array");

const files = [];
const writes = new Map();
for (const [ordinal, record] of records.entries()) {
  const { kind, dir, stem } = classify(record, ordinal);
  const normalized = normalizeAppSql(record.sql);
  const body = JSON.stringify([record]);
  // Content fingerprint: the file name must change whenever the bytes change.
  const fingerprint = fnv1a32(body);
  const path = `${dir}/${stem}-${fingerprint}.json`;
  writes.set(join(ROOT, path), body);
  files.push({
    path,
    kind,
    fp: fingerprint,
    len: normalized.length,
    hash: fnv1a32(normalized),
    bytes: String(record.data.rows[0][record.data.columns[0]]).length,
  });
}

// Keep the index stable across runs: dashboard first, then path order.
files.sort((left, right) => (left.kind === right.kind ? left.path.localeCompare(right.path) : left.kind === "dashboard" ? -1 : 1));
const index = { version: 1, algorithm: "fnv1a32/16+len", files };
writes.set(INDEX_PATH, `${JSON.stringify(index, null, 2)}\n`);

let changed = 0;
for (const [path, body] of writes) {
  const current = existsSync(path) ? readFileSync(path, "utf8") : null;
  if (check) {
    if (current !== body) {
      console.error(`STALE ${path}`);
      changed += 1;
    }
    continue;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

// Shards from an earlier fingerprint hold a recording that no longer applies and
// nothing links to them any more. Write mode removes them; check mode reports
// them as drift so a hand-made commit cannot leave dead data behind.
const expected = new Set(files.map((file) => file.path));
const orphans = [];
for (const dir of SHARD_DIRS) {
  const absolute = join(ROOT, dir);
  if (!existsSync(absolute)) continue;
  for (const name of readdirSync(absolute)) {
    if (!name.endsWith(".json")) continue;
    const path = `${dir}/${name}`;
    if (expected.has(path)) continue;
    orphans.push(path);
    if (check) {
      console.error(`ORPHAN ${join(ROOT, path)}`);
      changed += 1;
    } else {
      rmSync(join(ROOT, path));
    }
  }
}

// A recording refreshed after the split was generated means the shards answer
// with older data than the archived file — and the fallback would disagree with
// the happy path. Fatal in both modes: write mode just regenerated, so a hit here
// means the source is newer than the files this run wrote (clock edge) and the
// numbers on disk cannot be trusted.
const newestShard = files.reduce((newest, file) => {
  const path = join(ROOT, file.path);
  return existsSync(path) ? Math.max(newest, statSync(path).mtimeMs) : newest;
}, 0);
const sourceMtime = statSync(SOURCE).mtimeMs;
if (sourceMtime > newestShard) {
  console.error(
    `DRIFT app-query-data.json (${new Date(sourceMtime).toISOString()}) is newer than every split file ` +
      `(${new Date(newestShard).toISOString()}); re-run node scripts/atlas-split-snapshots.mjs`,
  );
  process.exit(1);
}

if (check && changed > 0) {
  console.error(`${changed} snapshot file(s) do not match app-query-data.json; re-run node scripts/atlas-split-snapshots.mjs`);
  process.exit(1);
}

console.log(["path", "kind", "bytes", "fp", "normalizedSql", "hash"].join("\t"));
for (const file of files) {
  console.log(
    [file.path, file.kind, Buffer.byteLength(writes.get(join(ROOT, file.path))), file.fp, file.len, file.hash].join("\t"),
  );
}
console.log(`${check ? "verified" : "wrote"} ${files.length} snapshot file(s) + app-query-index.json`);
if (!check && orphans.length) console.log(`removed ${orphans.length} stale shard(s): ${orphans.join(", ")}`);
