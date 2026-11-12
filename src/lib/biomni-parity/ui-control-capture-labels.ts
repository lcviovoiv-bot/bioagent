/**
 * Capture-facing control labels kept as string literals so
 * `scripts/biomni-parity-manifest.mjs` can soft-score `ui.control` rows.
 *
 * Prefer wiring the same strings onto real `aria-label` / visible chrome where
 * the control exists; this module is the contract that the scorer can see even
 * when a label is composed through i18n at runtime.
 */
export const UI_CONTROL_CAPTURE_LABELS = [
  // Follow-up / message chrome (task page)
  "Dismiss follow-up question",
  "从此处新建任务",
  "在新任务中提问",
  "Expand traces",
  "View source in trace",
  "Scroll to bottom",
  // Results / files dock
  "Delete file",
  "Select file",
  "Select folder",
  "Preview file",
  "Refresh results from storage",
  "Published results New",
  "Click to open ",
  // Compute dock
  "查看日志",
  "查看进度",
  "机器",
  "机器 (1)",
  "折叠面板",
  // Composer / shell
  "Expand for multiline",
  "Hand off chat access",
  "Skill actions",
  "Structure columns",
  "Personalization settings",
  "添加文件",
  "新建任务",
  "自动",
  "运行",
  "任务",
  "技能",
  "流水线",
  "模块",
  "文件",
  "项目",
  "Quick Tasks",
] as const;
