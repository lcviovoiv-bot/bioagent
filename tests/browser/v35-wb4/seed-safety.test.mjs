import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateFixtureTargets } from "./seed-safety.mjs";

const seedScript = fileURLToPath(new URL("./seed.mjs", import.meta.url));

function tempDir(label) {
  return mkdtempSync(join(tmpdir(), `wb4b-${label}-`));
}

test("existing database sentinel is refused without changing bytes", (t) => {
  const root = tempDir("existing-db");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sentinel = Buffer.from("do not alter this pre-existing database sentinel\n");
  writeFileSync(join(root, "wb4b.db"), sentinel, { flag: "wx" });

  assert.throws(() => validateFixtureTargets(root), /existing database/);
  assert.deepEqual(readFileSync(join(root, "wb4b.db")), sentinel);
});

test("artifact-root junction escape is refused and outside sentinel remains unchanged", (t) => {
  const root = tempDir("junction-root");
  const outside = tempDir("junction-outside");
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  const sentinelPath = join(outside, "sentinel.txt");
  const sentinel = Buffer.from("outside fixture boundary\n");
  writeFileSync(sentinelPath, sentinel, { flag: "wx" });
  symlinkSync(outside, join(root, "artifacts"), "junction");

  assert.throws(() => validateFixtureTargets(root), /symlink or junction/);
  assert.deepEqual(readFileSync(sentinelPath), sentinel);
  assert.deepEqual(readdirSync(outside), ["sentinel.txt"]);
});

test("seed preflight failure with hostile external DB settings has no external writes", (t) => {
  const root = tempDir("occupied-root");
  const outside = tempDir("external-target");
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  const sentinelPath = join(root, "wb4b.db");
  const sentinel = Buffer.from("existing database must remain untouched\n");
  writeFileSync(sentinelPath, sentinel, { flag: "wx" });

  let failure;
  try {
    execFileSync(process.execPath, [seedScript], {
      env: {
        ...process.env,
        BIOGENIUS_TEST_FIXTURE_ROOT: root,
        DATABASE_URL: `file:${join(outside, "external.db").replaceAll("\\", "/")}`,
        BIOGENIUS_ARTIFACT_ROOT: join(outside, "external-artifacts"),
      },
      stdio: "pipe",
    });
  } catch (error) { failure = error; }

  assert.ok(failure, "an already existing fixture root must fail closed");
  assert.deepEqual(readFileSync(sentinelPath), sentinel);
  assert.deepEqual(readdirSync(outside), []);
  assert.match(String(failure.stderr), /EEXIST|already exists/i);
});
