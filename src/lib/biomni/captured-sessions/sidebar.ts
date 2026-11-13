/**
 * Captured BioAgent Lab sidebar for the 2026-11-09 airway session.
 *
 * Task list, awaiting-input state and user uploads come from the captured DOM
 * (analysis-complete-20261109.json) and the captured messages API
 * (attached_files sizes). The replay route passes these through BioAgentShell
 * captured* props, so the same sidebar renders without touching live APIs.
 */
import type { ListedFile, SidebarTask } from "@/components/workbench/biomni/BiomniShell";

export type CapturedShellSidebar = {
  projectName: string;
  tasks: SidebarTask[];
  files: ListedFile[];
  flatTasks: boolean;
  /** Archive what-can keeps completed rows expanded under the h-px divider. */
  doneCollapsed?: boolean;
};

export const AIRWAY_CAPTURED_SIDEBAR: CapturedShellSidebar = {
  "projectName": "Quick Tasks",
  "tasks": [
    {
      "id": "captured-task-explore-geo",
      "conversationId": "captured-explore-geo-dataset",
      "planId": "",
      "title": "Explore a GEO dataset",
      "status": "done",
      "pipelineId": "",
      "createdAt": "2026-10-26T01:27:00.000Z",
      "done": true
    },
    {
      "id": "captured-task-airway",
      "conversationId": "captured-airway-20261109",
      "planId": "",
      "title": "Bulk RNA-seq Analysis Plan",
      "status": "done",
      "pipelineId": "",
      "createdAt": "2026-11-09T01:21:00.000Z",
      "done": false
    },
    {
      "id": "captured-task-test-ack",
      "conversationId": "captured-test-message-ack",
      "planId": "",
      "title": "Test Message Acknowledgment",
      "status": "done",
      "pipelineId": "",
      "createdAt": "2026-11-02T01:27:00.000Z",
      "done": true
    },
    {
      "id": "captured-task-rea-dump",
      "conversationId": "captured-rea-tooluniverse-dump",
      "planId": "",
      "title": "REA tooluniverse dump",
      "status": "done",
      "pipelineId": "",
      "createdAt": "2026-10-26T01:27:00.000Z",
      "done": true
    },
    {
      "id": "captured-task-test-create",
      "conversationId": "captured-test-create",
      "planId": "",
      "title": "test create",
      "status": "done",
      "pipelineId": "",
      "createdAt": "2026-10-26T01:27:00.000Z",
      "done": true
    },
    {
      "id": "captured-task-analyze-geo",
      "conversationId": "captured-analyze-gene-expression",
      "planId": "",
      "title": "Analyze gene expression data",
      "status": "done",
      "pipelineId": "",
      "createdAt": "2026-10-26T01:27:00.000Z",
      "done": true
    },
    {
      "id": "captured-task-what-can",
      "conversationId": "captured-what-can-biomni-help",
      "planId": "",
      "title": "What can Biomni help me with?",
      "status": "done",
      "pipelineId": "",
      "createdAt": "2026-10-26T01:27:00.000Z",
      "done": true
    }
  ],
  "files": [
    {
      "id": "captured-upload-airway-metadata",
      "name": "airway_metadata.csv",
      "size": 331,
      "createdAt": "2026-11-09T01:20:00.000Z"
    },
    {
      "id": "captured-upload-airway-rawcounts",
      "name": "airway_rawcounts.csv",
      "size": 2297790,
      "createdAt": "2026-11-09T01:20:00.000Z"
    }
  ],
  "flatTasks": false
};
