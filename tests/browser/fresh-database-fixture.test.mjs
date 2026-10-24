import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareFreshDatabaseFixture } from "./fresh-database-fixture.mjs";

test("existing sentinel database cannot be changed", (t) => {
  const root = mkdtempSync(join(tmpdir(), "bioagent-fixture-guard-")); t.after(() => rmSync(root, { recursive:true, force:true }));
  const db = join(root, "existing.db"); writeFileSync(db, "sentinel");
  assert.throws(() => prepareFreshDatabaseFixture(db, join(root,"account.json")), /existing/);
  assert.equal(readFileSync(db,"utf8"), "sentinel");
});
test("fresh sibling outputs are reserved, missing or external arguments refused", (t) => {
  const parent = mkdtempSync(join(tmpdir(), "bioagent-fixture-guard-")); t.after(() => rmSync(parent, { recursive:true, force:true }));
  assert.throws(() => prepareFreshDatabaseFixture(), /required/);
  assert.throws(() => prepareFreshDatabaseFixture(join(parent,"new","db"), join(parent,"other","account")), /siblings/);
  const p = prepareFreshDatabaseFixture(join(parent,"new","db"), join(parent,"new","account"));
  assert.equal(readFileSync(p.database).length, 0);
  assert.throws(() => prepareFreshDatabaseFixture(p.database,p.account), /existing/);
});
test("junction parent is rejected before writing outside the intended directory", (t) => {
  const parent = mkdtempSync(join(tmpdir(), "bioagent-fixture-guard-")); t.after(() => rmSync(parent, { recursive:true, force:true }));
  const outside=join(parent,"outside"),link=join(parent,"link"); mkdirSync(outside);
  try { symlinkSync(outside,link,process.platform==="win32"?"junction":"dir"); } catch { t.skip("symlink creation unavailable");return; }
  assert.throws(() => prepareFreshDatabaseFixture(join(link,"new","db"),join(link,"new","account")),/junction/);
  assert.equal(existsSync(join(outside,"new")),false);
});
