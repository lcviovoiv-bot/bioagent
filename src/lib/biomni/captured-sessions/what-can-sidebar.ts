/**
 * Sidebar fixture aligned with `_ui_capture` task page `sess_28e869298616` (2026-10-28).
 *
 * Archive HTML keeps English compact ages (`2d ago` / `1d ago`) on the zh chrome
 * surface, and marks Analyze/Explore as awaiting (等待输入 2) with What-can completed.
 */
import type { CapturedShellSidebar } from "./sidebar";

export const WHAT_CAN_CAPTURED_SIDEBAR: CapturedShellSidebar = {
  /** Sidebar title on Biomni zh Lab is `快速任务`; breadcrumb stays English elsewhere. */
  projectName: "快速任务",
  /** Archive splits awaiting vs done with an h-px+chevron divider — not a flat list. */
  flatTasks: false,
  doneCollapsed: false,
  tasks: [
    {
      id: "captured-task-analyze-geo",
      conversationId: "captured-analyze-gene-expression",
      planId: "",
      title: "Analyze gene expression data",
      status: "idle",
      pipelineId: "",
      createdAt: "2026-11-10T12:00:00.000Z",
      ageLabel: "2d ago",
      done: false,
    },
    {
      id: "captured-task-explore-geo",
      conversationId: "captured-explore-geo-dataset",
      planId: "",
      title: "Explore a GEO dataset",
      status: "idle",
      pipelineId: "",
      createdAt: "2026-11-10T12:00:00.000Z",
      ageLabel: "2d ago",
      done: false,
    },
    {
      id: "captured-task-rea-dump",
      conversationId: "captured-rea-tooluniverse-dump",
      planId: "",
      title: "REA private pkg dump",
      status: "done",
      pipelineId: "",
      createdAt: "2026-11-11T12:00:00.000Z",
      ageLabel: "1d ago",
      done: true,
    },
    {
      id: "captured-task-airway-pipeline",
      conversationId: "captured-airway-20261109",
      planId: "",
      title: "Data Analysis Complete Pipeline",
      status: "done",
      pipelineId: "",
      createdAt: "2026-11-10T12:00:00.000Z",
      ageLabel: "2d ago",
      done: true,
    },
    {
      id: "captured-task-what-can",
      conversationId: "captured-what-can-biomni-help",
      planId: "",
      title: "What can Biomni help me with?",
      status: "done",
      pipelineId: "",
      createdAt: "2026-10-20T01:03:51.960000",
      ageLabel: "2d ago",
      done: true,
    },
  ],
  files: [
    {
      id: "captured-upload-airway-metadata",
      name: "airway_metadata.csv",
      size: 331,
      createdAt: "2026-11-10T12:00:00.000Z",
      ageLabel: "2d ago",
    },
    {
      id: "captured-upload-airway-rawcounts",
      name: "airway_rawcounts.csv",
      size: 2297790,
      createdAt: "2026-11-10T12:00:00.000Z",
      ageLabel: "2d ago",
    },
  ],
};
