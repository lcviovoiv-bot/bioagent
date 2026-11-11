"use client";

/* B1-0: the task page workbench is split into task/*.tsx. This module keeps the
 * historical import surface stable for pages and tests. */

export { ChatView } from "./task/TaskShell";

export {
  DockPanel,
  computeJobsFromPayload,
  notesStorageKey,
  readStoredNote,
} from "./task/TaskDock";
export type { ComputeJob, PanelLoadState } from "./task/TaskDock";

export { normalizeTraceMessage } from "./task/TaskTrace";

export {
  CAPTURED_FILE_PREFIX,
  ClarificationCardView,
  buildClarificationSubmission,
  clarificationAnswerSummary,
  clarificationAnswersComplete,
  clarificationCardFromCards,
  clarificationErrorMessage,
  clarificationUiStatus,
  isCapturedResultFile,
  mdComponents,
  newClarificationSubmissionId,
} from "./task/ChatColumn";
export type {
  CapturedBiomniSession,
  CapturedPlanStep,
  CapturedPlanStepState,
  CapturedSessionAttachment,
  CapturedSessionCard,
  CapturedSessionMessage,
  CapturedSessionResultFile,
  CapturedSessionTodo,
  ClarificationUiStatus,
  MessageArtifact,
} from "./task/ChatColumn";
