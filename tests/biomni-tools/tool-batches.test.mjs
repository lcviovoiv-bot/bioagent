/**
 * Consistency tests for the WP4 tool batch deliverables.
 *
 * Pure Node: reads the generated JSON + Markdown and the oracle fixture, and asserts
 * that the numbers in the report match the machine-readable artifact. It does not
 * import the TypeScript registry and does not execute any Biomni tool.
 *
 *   node --test tests/biomni-tools/tool-batches.test.mjs
 *
 * (npm test only globs tests/*.test.ts, so this file is run explicitly by WP4 CI.)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
const BATCH_JSON = join(REPO, "docs", "biomni-tools", "tool-batches-20261109.json");
const BATCH_MD = join(REPO, "docs", "biomni-tools", "TOOL-BATCHES-20261109.md");
const ORACLE_FIXTURE = join(HERE, "fixtures", "a-batch-oracles-20261109.json");
const MATRIX = join(REPO, "data", "biomni-tools", "tool-matrix.json");

const batch = JSON.parse(readFileSync(BATCH_JSON, "utf8"));
const markdown = readFileSync(BATCH_MD, "utf8");
const oracle = JSON.parse(readFileSync(ORACLE_FIXTURE, "utf8"));
const matrix = JSON.parse(readFileSync(MATRIX, "utf8"));

const rows = batch.tools;
const byKey = new Map(rows.map((row) => [`${row.module}.${row.name}`, row]));

test("batch JSON covers all 229 tool-matrix rows exactly once", () => {
  assert.equal(rows.length, 229);
  assert.equal(rows.length, matrix.summary.matrixTools);
  const keys = new Set(rows.map((row) => `${row.module}.${row.name}`));
  assert.equal(keys.size, 229, "duplicate module.name rows");
  const matrixKeys = new Set(matrix.tools.map((tool) => `${tool.module}.${tool.name}`));
  assert.equal(matrixKeys.size, keys.size);
  for (const key of matrixKeys) assert.ok(keys.has(key), `${key} missing from the batch JSON`);
});

test("batch counts are A + B + C = 229 and categories are valid", () => {
  const counts = { A: 0, B: 0, C: 0 };
  for (const row of rows) {
    assert.ok(["A", "B", "C"].includes(row.batch), `${row.module}.${row.name} has batch ${row.batch}`);
    counts[row.batch] += 1;
  }
  assert.deepEqual(counts, { A: batch.summary.A, B: batch.summary.B, C: batch.summary.C });
  assert.equal(counts.A + counts.B + counts.C, 229);
  assert.ok(counts.A > 0 && counts.B > 0 && counts.C > 0);
});

test("report Markdown repeats the JSON summary numbers", () => {
  for (const value of [batch.summary.A, batch.summary.B, batch.summary.C]) {
    assert.ok(markdown.includes(String(value)), `report is missing batch count ${value}`);
  }
  assert.ok(markdown.includes("229"), "report is missing the denominator 229");
  assert.ok(markdown.includes("17"), "report is missing the parameter-difference count 17");
});

test("every non registry-only row points at an upstream source location", () => {
  const registryOnly = rows.filter((row) => row.reasons.length === 1 && row.reasons[0] === "registry-only");
  assert.equal(registryOnly.length, batch.summary.registryOnly);
  for (const row of rows) {
    if (registryOnly.includes(row)) {
      assert.equal(row.upstream, null, `${row.module}.${row.name} should not have an upstream location`);
      continue;
    }
    assert.ok(row.upstream, `${row.module}.${row.name} has no upstream location`);
    assert.match(row.upstream.file, /^upstream\/biomni\/biomni\/tool\/.+\.py$/);
    assert.ok(Number.isInteger(row.upstream.line) && row.upstream.line > 0, `${row.name} line`);
    assert.ok(Number.isInteger(row.upstream.endLine) && row.upstream.endLine >= row.upstream.line);
  }
});

test("A rows are offline, B rows have network evidence, C rows name a reason", () => {
  for (const row of rows) {
    if (row.batch === "A") {
      assert.equal(row.networkEvidence, "", `${row.module}.${row.name} A row has network evidence`);
      assert.deepEqual(row.apiHosts, [], `${row.module}.${row.name} A row has API hosts`);
      assert.deepEqual(row.credentials, [], `${row.module}.${row.name} A row needs credentials`);
      if (row.reasons[0] !== "registry-only") {
        assert.deepEqual(row.reasons, [], `${row.module}.${row.name} A row has C reasons`);
      }
    } else if (row.batch === "B") {
      assert.notEqual(row.networkEvidence, "", `${row.module}.${row.name} B row lacks network evidence`);
    } else {
      assert.ok(row.reasons.length > 0, `${row.module}.${row.name} C row has no reason`);
    }
  }
});

test("the 17 parameter differences are listed once each with a concrete diff", () => {
  assert.equal(batch.paramDiffs.length, 17);
  assert.equal(batch.paramDiffs.length, matrix.summary.paramParityDiffs);
  const seen = new Set();
  for (const diff of batch.paramDiffs) {
    const key = `${diff.module}.${diff.name}`;
    assert.ok(!seen.has(key), `duplicate param diff ${key}`);
    seen.add(key);
    const hasDiff =
      diff.pythonOnly.length > 0 || diff.tsOnly.length > 0 || diff.requiredMismatch.length > 0;
    assert.ok(hasDiff, `${key} is listed but has no actual difference`);
    assert.ok(diff.impact.length > 0 && diff.fix.length > 0, `${key} needs impact + fix`);
  }
});

test("the recorded A-batch oracle covers at least 3 distinct A tools", () => {
  assert.ok(oracle.cases.length >= 3);
  const tools = new Set(oracle.cases.map((item) => item.tool));
  assert.ok(tools.size >= 3, `only ${tools.size} tools covered`);
  for (const tool of tools) {
    const row = byKey.get(tool);
    assert.ok(row, `${tool} not in the batch JSON`);
    assert.equal(row.batch, "A", `${tool} is not an A-batch tool`);
  }
  for (const item of oracle.cases) {
    assert.ok(item.expected !== undefined, `${item.id} has no recorded output`);
  }
});
