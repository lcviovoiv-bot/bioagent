import { localAdapter } from "@/lib/hpc/local";
import { mockAdapter } from "@/lib/hpc/mock";
import { biomasterAdapter } from "@/lib/hpc/biomaster";
import type { AdapterName, HpcAdapter } from "@/lib/hpc/types";

export function getAdapter(name?: string): HpcAdapter {
  const n = (name || process.env.HPC_ADAPTER || "local") as AdapterName;
  if (n === "mock") return mockAdapter;
  if (n === "biomaster") return biomasterAdapter;
  if (n === "tianhe-yh") {
    throw new Error("TianheYhAdapter 需长沙侧 HPC Gateway，首期未启用");
  }
  return localAdapter;
}
