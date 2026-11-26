import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { fnv1a32, normalizeAppSql } from "../src/lib/atlas/fingerprint";
import { addTarget } from "../scripts/atlas-add-target";
import { SNAPSHOT_LOCK_DIR, SNAPSHOT_LOCK_FILE, STALE_LOCK_MS } from "../scripts/atlas-add-target";

test("ASK delivery streams into both archives with original cell text, kind and retry identity", () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-delivery-"));
  const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
  const captures = [
    { app: "atlas", kind: "dashboard", param: "ad", file: "atlas/d/ad-5d5af6f5.json", i: 0 },
    { app: "atlas", kind: "target", param: "APP", file: "atlas/p/APP-4cd6c7d3.json", i: 0 },
    { app: "mjff", kind: "target", param: "TMEM175", file: "mjff/app-query-data.json", i: 1 },
  ].map(({ app, kind, param, file, i }) => {
    const { sql, data } = read(join("public/bioagent-apps", file))[i];
    const norm = normalizeAppSql(sql);
    return { app, kind, param, value: data.rows[0][data.columns[0]], len: norm.length, hash: fnv1a32(norm) };
  });
  const input = join(dir, "delivery.jsonl");
  const manifest = join(dir, "manifest.json");
  const index = join(dir, "app-query-index.json");
  const archive = join(dir, "app-query-data.json");
  function run(app: string, apply: boolean, expectedStatus = 0) {
    const args = ["--import", "tsx", "scripts/atlas-snapshot-backfill.mjs",
      "--root", dir, "--manifest", manifest, "--input", input, "--app", app];
    if (apply) args.push("--apply");
    const result = spawnSync(process.execPath, args, { encoding: "utf8" });
    assert.equal(result.status, expectedStatus, result.stderr + result.stdout);
    return JSON.parse(result.stdout);
  }
  try {
    writeFileSync(input, captures.map(({ app, kind, param, value }) => JSON.stringify({ app, kind, param, value })).join("\n"));
    writeFileSync(manifest, JSON.stringify(captures.map(({ app, kind, param, len, hash }) => ({ app, kind, param, len, hash }))));
    writeFileSync(index, '{"version":1,"files":[]}');
    writeFileSync(archive, "[]");
    assert.equal(run("atlas", false).accepted, 2);
    assert.equal(read(index).files.length, 0);
    assert.equal(run("atlas", true).written, 2);
    assert.equal(run("mjff", true).written, 1);
    assert.equal(run("atlas", true).skipped, 2);
    assert.equal(run("mjff", true).skipped, 1);
    for (const entry of read(index).files) {
      const capture = captures.find((row) => row.hash === entry.hash)!;
      assert.equal(entry.kind, capture.kind);
      assert.equal(entry.len, capture.len);
      const text = readFileSync(join(dir, entry.path), "utf8");
      assert.equal(entry.fp, fnv1a32(text));
      const column = entry.kind === "dashboard" ? "json_build_object" : "coalesce";
      assert.equal(JSON.parse(text)[0].data.rows[0][column], capture.value);
    }
    assert.equal(read(archive)[0].data.rows[0].coalesce, captures[2].value);
    writeFileSync(input, JSON.stringify({ ...captures[0], param: "uc" }));
    const invalid = run("atlas", true, 1);
    assert.equal(invalid.written, 0);
    assert.match(Object.keys(invalid.rejectReasons).join(), /disease-mismatch/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ *
 * 欠账回归：#707 遗留的锁回收、已录制分类、失败可诊断、验收顺序提示
 * ------------------------------------------------------------------ */

const PUBLIC = join("public", "bioagent-apps");
const BACKFILL = "scripts/atlas-snapshot-backfill.mjs";
const SPLIT = "scripts/atlas-split-snapshots.mjs";

/** 按录制快照造一条可校验的 delivery 行：只把靶点符号换成目标基因。 */
function deliveryRow(gene: string, kind: "target" | "dashboard" = "target") {
  const file = kind === "dashboard" ? "atlas/d/ad-5d5af6f5.json" : "atlas/p/APP-4cd6c7d3.json";
  const snapshot = JSON.parse(readFileSync(join(PUBLIC, file), "utf8"))[0];
  const payload = JSON.parse(snapshot.data.rows[0][snapshot.data.columns[0]]);
  if (kind === "dashboard") payload.disease.dashboard_profile_parameter = gene;
  else payload.target.gene_symbol = gene.toUpperCase();
  return { app: "atlas", kind, param: gene, value: JSON.stringify(payload) };
}

function runBackfill(dir: string, input: string, extra: string[] = []) {
  return spawnSync(process.execPath, ["--import", "tsx", BACKFILL, "--root", dir, "--input", input, ...extra], {
    encoding: "utf8",
  });
}

test("a delivery row already on disk is counted as already-recorded, not rejected", () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-already-recorded-"));
  try {
    const input = join(dir, "rows.jsonl");
    const manifest = join(dir, "manifest.json");
    // 空清单：PSEN1 是已录制的对照样本，不属于缺口。
    writeFileSync(manifest, "[]");
    writeFileSync(join(dir, "app-query-index.json"), readFileSync(join(PUBLIC, "atlas/app-query-index.json"), "utf8"));
    writeFileSync(input, JSON.stringify(deliveryRow("PSEN1")));

    const recorded = runBackfill(dir, input, ["--app", "atlas", "--manifest", manifest]);
    assert.equal(recorded.status, 0, recorded.stderr + recorded.stdout);
    const report = JSON.parse(recorded.stdout);
    assert.equal(report.alreadyRecorded, 1);
    assert.equal(report.rejected, 0);
    assert.equal(report.written, 0);

    // 清单外且磁盘上没有的查询仍是拒绝：不能把「来历不明」洗成「已录制」。
    writeFileSync(input, JSON.stringify(deliveryRow("NOPE1")));
    const unknown = runBackfill(dir, input, ["--app", "atlas", "--manifest", manifest]);
    assert.equal(unknown.status, 1, unknown.stderr + unknown.stdout);
    const unknownReport = JSON.parse(unknown.stdout);
    assert.equal(unknownReport.alreadyRecorded, 0);
    assert.equal(unknownReport.rejected, 1);
    assert.match(Object.keys(unknownReport.rejectReasons).join(), /not-in-manifest/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an apply that cannot write reports a structured error, not a bare stack", () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-no-index-"));
  try {
    const input = join(dir, "rows.jsonl");
    writeFileSync(input, JSON.stringify(deliveryRow("A4GALT")));
    const result = runBackfill(dir, input, ["--app", "atlas", "--apply"]);

    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stderr, /^\s+at .*atlas-add-target\.ts/m, "uncaught stack must not be the failure mode");
    const line = result.stderr.split(/\r?\n/).find((text) => text.trim().startsWith("{"));
    assert.ok(line, `stderr must carry one JSON error line: ${result.stderr}`);
    const error = JSON.parse(line);
    assert.equal(error.ok, false);
    assert.equal(error.code, "snapshot_index_missing");
    assert.match(error.message, /app-query-index\.json/);
    assert.match(error.path, /app-query-index\.json$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a stale snapshot lock is reclaimed with one line, a live holder is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-lock-"));
  const lock = join(dir, SNAPSHOT_LOCK_DIR);
  const owner = join(lock, SNAPSHOT_LOCK_FILE);
  const sql = "SELECT * FROM targets WHERE gene = 'APOE'";
  try {
    writeFileSync(join(dir, "app-query-index.json"), '{"version":1,"files":[]}');

    // 活着的持有者：结构化拒绝，锁原样保留，绝不抢占。
    mkdirSync(lock);
    writeFileSync(owner, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    assert.throws(
      () => addTarget({ root: dir, sql, profile: {} }),
      (error: Error & { code?: string; path?: string }) =>
        error.code === "snapshot_write_locked" && String(error.path).endsWith(SNAPSHOT_LOCK_DIR),
    );
    assert.ok(readFileSync(owner, "utf8").includes(String(process.pid)), "live owner must not be removed");

    // 死 pid：回收并继续写入。
    writeFileSync(owner, JSON.stringify({ pid: 999999, startedAt: "2026-11-26T00:00:00.000Z" }));
    const messages: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => messages.push(args.join(" "));
    try {
      assert.equal(addTarget({ root: dir, sql, profile: {} }).status, "added");
    } finally {
      console.error = original;
    }
    assert.match(messages.join("\n"), /回收陈旧锁/);
    assert.equal(existsSync(lock), false);

    // 没有 owner.json 但 mtime 已超阈值：同样回收。
    mkdirSync(lock);
    const stale = (Date.now() - STALE_LOCK_MS - 60_000) / 1000;
    utimesSync(lock, stale, stale);
    writeFileSync(join(dir, "profile.json"), "{}");
    const rerun = spawnSync(
      process.execPath,
      ["--import", "tsx", "scripts/atlas-add-target.ts", "--root", dir, "--sql", "SELECT * FROM targets WHERE gene = 'APOE2'", "--profile", join(dir, "profile.json")],
      { encoding: "utf8" },
    );
    assert.equal(rerun.status, 0, rerun.stderr);
    assert.match(rerun.stderr, /回收陈旧锁/);
    assert.equal(existsSync(lock), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--check warns that a post-backfill run is expected to fail, and names the real gate", () => {
  const cwd = mkdtempSync(join(tmpdir(), "atlas-check-hint-"));
  try {
    const root = join(cwd, "public", "bioagent-apps", "atlas");
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "app-query-data.json"), "[]");
    writeFileSync(join(root, "app-query-index.json"), '{"version":1,"algorithm":"fnv1a32/16+len","files":[]}\n');
    const result = spawnSync(process.execPath, [join(process.cwd(), SPLIT), "--check"], { cwd, encoding: "utf8" });
    assert.match(result.stderr, /回填/);
    assert.match(result.stderr, /atlas-snapshot-backfill\.mjs --app/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
