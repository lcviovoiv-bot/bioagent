import type { BiogeniusChainStep } from "@/lib/biogenius/client";

/** Template id for local / BioAgent-demo PLAN without LLM. */
export const BIOGENIUS_DEMO_TEMPLATE_ID = "biogenius-demo-local";

/**
 * Class-1 chain steps for `biogenius-v1` under `useDemoData`.
 * Tools are catalog SKUs outside LLM_REQUIRED_SKUS so gateway Execute/Debug/Check
 * use `run_class1_local_step` (honest local stub — not Tianhe, not LLM codegen).
 */
export function biogeniusDemoChainSteps(): BiogeniusChainStep[] {
  return [
    {
      sku: "plot-agent-v1",
      label: "Demo：探索性质控 / 画图（本地 stub，无 LLM）",
      layer: "tool",
      phase: 1,
    },
    {
      sku: "enrichment-v1",
      label: "Demo：富集摘要（本地 stub，无 LLM）",
      layer: "tool",
      phase: 2,
    },
  ];
}
