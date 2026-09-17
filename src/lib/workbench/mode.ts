/** Workbench entry modes — same confirm/freeze gate for any mode that runs compute. */
export const WORKBENCH_MODES = ["explore", "orchestrate", "catalog"] as const;

export type WorkbenchMode = (typeof WORKBENCH_MODES)[number];

export const WORKBENCH_MODE_LABELS: Record<WorkbenchMode, string> = {
  explore: "探索",
  orchestrate: "编排",
  catalog: "目录",
};

export const WORKBENCH_MODE_HINTS: Record<WorkbenchMode, string> = {
  explore: "检索 + Know-How 引用；可探讨假设，不默认冻结作业",
  orchestrate: "优先链分解 → 草案 + 逐步 Plan→Confirm→Exec→Debug→Check",
  catalog: "点选目录短路径起草；确认后才预冻结",
};

export function parseWorkbenchMode(raw: string | null | undefined): WorkbenchMode | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === "explore" || v === "orchestrate" || v === "catalog") return v;
  if (v === "探索") return "explore";
  if (v === "编排") return "orchestrate";
  if (v === "目录") return "catalog";
  return null;
}

export function isWorkbenchMode(v: unknown): v is WorkbenchMode {
  return typeof v === "string" && (WORKBENCH_MODES as readonly string[]).includes(v);
}
