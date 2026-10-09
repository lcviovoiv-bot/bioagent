import { RunnerUserError } from "@/lib/pipelines/real/types";

export function requestedMethod(params: Record<string, unknown> | undefined): string {
  return String(params?.method ?? params?.tool ?? "")
    .trim()
    .toLowerCase();
}

/**
 * Fail when the caller names a tool this runner does not execute.
 * An empty method is the default table-level path.
 */
export function refuseBlockedMethod(
  params: Record<string, unknown> | undefined,
  blocked: Record<string, string>,
  allowed?: ReadonlySet<string>,
): void {
  const method = requestedMethod(params);
  if (!method) return;
  if (blocked[method] || (allowed && !allowed.has(method))) {
    const reason = blocked[method] || "该工具不在本步骤中。";
    throw new RunnerUserError(`请求了 ${method}，但工具缺失。${reason}作业失败，不返回占位结果。`);
  }
}
