import assert from "node:assert/strict";
import { test } from "node:test";
import { isKernelTurnArtifact } from "../src/lib/agent/biomni/kernel-artifact-match";

const plot = { path: "outputs/volcano_plot_GSE40419.png", size: 417733, mtimeMs: 100 };

test("collects new artifacts when the before-snapshot is missing", () => {
  assert.equal(isKernelTurnArtifact(plot, null), true);
  assert.equal(isKernelTurnArtifact(plot, undefined), true);
  assert.equal(isKernelTurnArtifact(plot, new Map()), true);
});

test("skips files that already existed with the same size and mtime", () => {
  const before = new Map([[plot.path, { size: plot.size, mtimeMs: plot.mtimeMs }]]);
  assert.equal(isKernelTurnArtifact(plot, before), false);
  assert.equal(isKernelTurnArtifact({ ...plot, mtimeMs: 200 }, before), true);
});

test("ignores caches, hidden temps, and non-result extensions", () => {
  assert.equal(isKernelTurnArtifact({ path: "__pycache__/x.png", size: 10, mtimeMs: 1 }, null), false);
  assert.equal(isKernelTurnArtifact({ path: ".partial.upload", size: 10, mtimeMs: 1 }, null), false);
  assert.equal(isKernelTurnArtifact({ path: "outputs/run.py", size: 10, mtimeMs: 1 }, null), false);
});
