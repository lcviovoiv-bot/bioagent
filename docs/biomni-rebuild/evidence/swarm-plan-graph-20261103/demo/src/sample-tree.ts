/**
 * Fixture for `child-task-graph.ts`.
 *
 * Deliberately awkward, because the interesting branches only fire on awkward
 * input:
 *
 *   - two plan tasks with two live sessions each, so fan-out pairing has to
 *     match by suffix instead of going all-to-all
 *   - a third session whose suffix matches nothing, so the round-robin
 *     fallback has to pick it up
 *   - a `step` and a `decision` that never have a session behind them
 *   - a plan task with no sessions at all, so a placeholder is emitted
 *   - a session marked `completed` that has a running child, so its badge has
 *     to be promoted back to `running`
 *   - one nested child, so containment edges and collapse have something to do
 *
 * Note `builds_on` on a *session* names the sibling `task_name`, not the plan
 * task name — that is the contract the shipped resolver expects.
 */
export const TREE_PLAN = {
  tasks: [
    { name: "Load and QC counts", kind: "task", stage: "Ingest", role: "data engineer" },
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
      name: "QC gate",
      kind: "decision",
      stage: "Analysis",
      builds_on: [{ name: "Cluster and annotate", label: "clusters" }],
      next: [{ name: "Write summary", when: "passes thresholds" }],
    },
    {
      name: "Compose report",
      kind: "task",
      stage: "Delivery",
      builds_on: [{ name: "Cluster and annotate", label: "clusters" }],
      output: "report.pdf",
    },
    {
      name: "Write summary",
      kind: "task",
      stage: "Delivery",
      under: "Compose report",
      count: 2,
      builds_on: [{ name: "Compose report", label: "report.pdf" }],
    },
  ],
};

const session = (
  id: string,
  parent: string,
  name: string,
  status: string,
  extra: Record<string, unknown> = {},
) => ({
  session_id: id,
  parent_session_id: parent,
  session_name: name,
  task_name: name,
  session_status: status,
  project_id: "p1",
  ...extra,
});

export const ROOT_ID = "s-root";

export const TREE_SESSIONS = [
  session("s1", ROOT_ID, "Load and QC counts sample_a", "completed"),
  session("s2", ROOT_ID, "Load and QC counts sample_b", "running"),
  session("s3", ROOT_ID, "Cluster and annotate sample_a", "completed", {
    builds_on: ["Load and QC counts sample_a"],
  }),
  session("s4", ROOT_ID, "Cluster and annotate sample_b", "running", {
    builds_on: ["Load and QC counts sample_b"],
  }),
  session("s5", ROOT_ID, "Compose report sample_a", "completed", {
    builds_on: ["Cluster and annotate sample_a"],
  }),
  session("s6", ROOT_ID, "Compose report sample_b", "queued", {
    builds_on: ["Cluster and annotate sample_b"],
  }),
  // suffix "sample_z" matches no upstream session -> round-robin fallback
  session("s7", ROOT_ID, "Compose report sample_z", "queued", {
    builds_on: ["Cluster and annotate sample_a"],
  }),
  // nested child of a completed parent -> promotes s1 back to "running"
  session("s8", "s1", "Inspect matrix", "running"),
];
