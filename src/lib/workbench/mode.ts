/** Workbench entry modes — UI is analysis-only (orchestrate); explore/catalog kept for API compat. */
export const WORKBENCH_MODES = ["explore", "orchestrate", "catalog"] as const;

export type WorkbenchMode = (typeof WORKBENCH_MODES)[number];

/** Default surface: former 编排, now labeled 分析. */
export const DEFAULT_WORKBENCH_MODE: WorkbenchMode = "orchestrate";

export const WORKBENCH_MODE_LABELS: Record<WorkbenchMode, string> = {
  explore: "探索",
  orchestrate: "分析",
  catalog: "目录",
};

export const WORKBENCH_MODE_HINTS: Record<WorkbenchMode, string> = {
  explore: "检索文献与经验知识；可探讨假设，不默认冻结作业",
  orchestrate: "描述课题或点选流程，生成分析草案；锁定后在右侧任务卡批准才会启动",
  catalog: "点选目录起草草案；确认后才预冻结",
};

export function parseWorkbenchMode(raw: string | null | undefined): WorkbenchMode | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === "explore" || v === "orchestrate" || v === "catalog") return v;
  if (v === "探索") return "explore";
  if (v === "编排" || v === "分析") return "orchestrate";
  if (v === "目录") return "catalog";
  return null;
}

export function isWorkbenchMode(v: unknown): v is WorkbenchMode {
  return typeof v === "string" && (WORKBENCH_MODES as readonly string[]).includes(v);
}
