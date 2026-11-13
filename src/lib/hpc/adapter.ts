import { localAdapter } from "@/lib/hpc/local";
import { mockAdapter } from "@/lib/hpc/mock";
import { tianheAdapter } from "@/lib/hpc/tianhe";
import { tianheStubAdapter } from "@/lib/hpc/tianhe-stub";
import { hpcAgentAdapter } from "@/lib/hpc/agent";
import { agentRuntimeAdapter } from "@/lib/hpc/agent-runtime";
import type { AdapterName, HpcAdapter } from "@/lib/hpc/types";

export function getAdapter(name?: string): HpcAdapter {
  const n = (name || process.env.HPC_ADAPTER || "local") as AdapterName;
  if (n === "agent-runtime") return agentRuntimeAdapter;
  if (n === "mock") return mockAdapter;
  if (n === "biogenius") throw new Error("biogenius_gateway_removed");
  if (n === "hpc-agent") return hpcAgentAdapter;
  if (n === "tianhe-yh") return tianheAdapter;
  if (n === "tianhe-stub") return tianheStubAdapter;
  return localAdapter;
}
