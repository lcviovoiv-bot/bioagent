/**
 * A hand-written `swarm_plan` that exercises every rule in the model:
 *   - `task` nodes hang off the root via `starts`
 *   - `step` nodes attach through `uses` (and lose their redundant `starts`)
 *   - `under` nests a step inside a task, so counts multiply (6 x 1)
 *   - `next` produces a `branch` edge; the branch that duplicates a `uses`
 *     edge suppresses the `uses` one
 *   - one branch closes a loop, which the layout demotes to an animated
 *     straight edge instead of breaking dagre
 */
export const SAMPLE_PLAN = {
  repeat_if: "any sample fails QC",
  tasks: [
    {
      name: "Load and QC counts",
      kind: "task",
      stage: "Ingest",
      role: "data engineer",
      note: "Validate matrix dimensions and metadata",
      output: "qc_report.html",
    },
    {
      name: "Normalize per sample",
      kind: "step",
      stage: "Ingest",
      under: "Load and QC counts",
      builds_on: [{ name: "Load and QC counts", label: "raw counts" }],
      count: 6,
      role: "pipeline",
    },
    {
      name: "Cluster and annotate",
      kind: "task",
      stage: "Analysis",
      role: "computational biologist",
      builds_on: [{ name: "Normalize per sample", label: "normalized matrix" }],
    },
    {
      name: "Marker gene panel",
      kind: "step",
      stage: "Analysis",
      builds_on: ["Cluster and annotate"],
      note: "Rank genes per cluster",
    },
    {
      name: "QC gate",
      kind: "decision",
      stage: "Analysis",
      builds_on: ["Cluster and annotate"],
      next: [
        { name: "Rerun normalization", when: "mito fraction > 0.2" },
        { name: "Compose report", when: "passes thresholds" },
      ],
    },
    {
      name: "Rerun normalization",
      kind: "step",
      stage: "Ingest",
      builds_on: ["QC gate"],
      note: "Loop back when QC gate fails",
      next: [{ name: "Normalize per sample", when: "retry with stricter filters" }],
    },
    {
      name: "Compose report",
      kind: "task",
      stage: "Delivery",
      builds_on: ["Marker gene panel", "QC gate"],
      output: "report.pdf",
      count: 1,
    },
  ],
};
