import { PIPELINE_PARENT_HUB } from "@/lib/pipelines/catalog";

/** Enrich spatial / ST hub hierarchy for plan UI (catalog or retrieve). */
export function hubHierarchyParams(
  pipelineId: string,
  existing?: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const parent = PIPELINE_PARENT_HUB[pipelineId];
  if (parent) {
    out.parentSku = existing?.parentSku || parent;
    out.delegateSku = existing?.delegateSku || pipelineId;
    out.gatewayDelegateNote =
      existing?.gatewayDelegateNote ||
      `${pipelineId} 为 ${parent} 下 ST 专精子节点；gateway 逐步 parent→child delegate 尚未全接线，计划 UI 已展示层级。`;
  } else if (pipelineId === "spatial-agent-v1") {
    out.parentSku = existing?.parentSku || "spatial-agent-v1";
    if (existing?.delegateSku) {
      out.delegateSku = existing.delegateSku;
    }
    out.gatewayDelegateNote =
      existing?.gatewayDelegateNote ||
      "spatial-agent-v1 为空间伞 hub；Visium/Xenium 专精应委派 st-agent-v1。gateway 逐步 delegate 尚未全接线。";
  }
  return out;
}
