import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { fnv1a32, normalizeAppSql } from "../src/lib/atlas/fingerprint";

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
