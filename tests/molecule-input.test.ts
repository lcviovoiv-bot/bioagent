import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_SMILES_LENGTH, moleculePromptBlock, sanitizeSmiles } from "../src/lib/runtime/molecule-input";

test("plain SMILES pass through trimmed", () => {
  assert.deepEqual(sanitizeSmiles("  CCO  "), { ok: true, smiles: "CCO" });
  assert.deepEqual(sanitizeSmiles("c1ccccc1"), { ok: true, smiles: "c1ccccc1" });
  assert.deepEqual(sanitizeSmiles("C[C@H](N)C(=O)O"), { ok: true, smiles: "C[C@H](N)C(=O)O" });
});

test("empty input is rejected", () => {
  assert.deepEqual(sanitizeSmiles(""), { ok: false, error: "empty" });
  assert.deepEqual(sanitizeSmiles("   "), { ok: false, error: "empty" });
});

test("over-long input is rejected instead of truncated", () => {
  assert.deepEqual(sanitizeSmiles("C".repeat(MAX_SMILES_LENGTH + 1)), { ok: false, error: "too_long" });
  assert.equal(sanitizeSmiles("C".repeat(MAX_SMILES_LENGTH)).ok, true);
});

test("characters outside the SMILES alphabet are rejected", () => {
  assert.deepEqual(sanitizeSmiles("CCO; DROP"), { ok: false, error: "invalid_characters" });
  assert.deepEqual(sanitizeSmiles("乙醇"), { ok: false, error: "invalid_characters" });
  assert.deepEqual(sanitizeSmiles("CCO\u0000"), { ok: false, error: "invalid_characters" });
});

test("the inserted block names the format and keeps the SMILES verbatim", () => {
  assert.equal(
    moleculePromptBlock(" CCO "),
    ["Molecule (SMILES):", "CCO", "Please analyze this molecule."].join("\n"),
  );
});

test("the block builder refuses invalid input", () => {
  assert.throws(() => moleculePromptBlock(""), /invalid_smiles:empty/);
});
