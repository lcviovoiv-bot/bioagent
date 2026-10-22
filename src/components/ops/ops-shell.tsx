"use client";

/**
 * 兼容层：后台外壳已迁到 `biomni-ops-shell`（与 /workbench 同一套壳体）。
 * 各页面仍从本文件导入 `OpsPageHeader`，这里只做转发，避免全量改 import。
 */
export { BioAgentOpsShell as OpsShell, OpsPageHeader } from "@/components/ops/biomni-ops-shell";
