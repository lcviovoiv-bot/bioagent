import assert from "node:assert/strict";
import { test } from "node:test";
import { deriveTodosFromA1Events, looksLikePlanMarkdown, planStepsFromMarkdown, planTitleFromMarkdown } from "../src/lib/agent/biomni/a1-todos";

test("A1 think/execute/observation/solution events become a round checklist", () => {
  const todos = deriveTodosFromA1Events([
    { type: "think", round: 0, text: "Load the GEO matrix first.\nThen plot." },
    { type: "execute", round: 0, text: "import pandas as pd" },
    { type: "observation", round: 0, text: "ok" },
    { type: "think", round: 1, text: "Draw the volcano plot." },
    { type: "execute", round: 1, text: "plt.savefig('volcano.png')" },
    { type: "solution", round: 1, text: "done" },
  ]);
  assert.equal(todos.length, 2);
  assert.equal(todos[0].label, "Load the GEO matrix first.");
  assert.equal(todos[0].state, "done");
  assert.equal(todos[1].label, "Draw the volcano plot.");
  assert.equal(todos[1].state, "done");
});

test("a live executing round is marked running", () => {
  const todos = deriveTodosFromA1Events([
    { kind: "thinking", round: 0, text: "Downloading GSE40419" },
    { kind: "execute", round: 0, text: "wget ..." },
  ]);
  assert.deepEqual(todos, [{ id: "round-0", label: "Downloading GSE40419", state: "running" }]);
});

test("plan markdown with Summary and Steps becomes a checklist", () => {
  const markdown = `# Airway RNA-seq plan

## Summary

Paired DESeq2 analysis.

## Steps

1. **Setup and data loading.** Copy scripts and validate counts.
2. **Sample-level QC.** PCA and distances.
3. **Normalization and differential expression.** Run the paired model.

## Deliverables

- deseq2_results.csv

## Assumptions

- padj < 0.05

## Compute

- under 15 min
`;
  assert.equal(looksLikePlanMarkdown(markdown), true);
  assert.equal(planTitleFromMarkdown(markdown), "Airway RNA-seq plan");
  const steps = planStepsFromMarkdown(markdown);
  assert.equal(steps.length, 3);
  assert.equal(steps[0]?.label, "Setup and data loading");
  assert.equal(steps[1]?.state, "pending");
});
