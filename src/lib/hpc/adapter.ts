import { localAdapter } from "@/lib/hpc/local";
import { mockAdapter } from "@/lib/hpc/mock";
import { biogeniusAdapter } from "@/lib/hpc/biogenius";
import type { AdapterName, HpcAdapter } from "@/lib/hpc/types";

export function getAdapter(name?: string): HpcAdapter {
  const n = (name || process.env.HPC_ADAPTER || "local") as AdapterName;
  if (n === "mock") return mockAdapter;
  if (n === "biogenius") return biogeniusAdapter;
  if (n === "tianhe-yh") {
    throw new Error("TianheYhAdapter 需长沙侧 HPC Gateway，首期未启用");
  }
  return localAdapter;
}
