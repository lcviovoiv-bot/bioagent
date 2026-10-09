import { isLiveSpatialExpert, LIVE_SPATIAL_EXPERT_IDS } from "@/lib/pipelines/real/ids";
import {
  spatialCommRunner,
  spatialDomainsRunner,
  spatialNeighborsRunner,
  spatialStatsRunner,
  spatialTxRunner,
} from "@/lib/pipelines/real/runners/spatial";
import { tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner, type RunnerOutput } from "@/lib/pipelines/real/types";

const EXPERTS = {
  "spatial-tx-v1": spatialTxRunner,
  "spatial-neighbors-v1": spatialNeighborsRunner,
  "spatial-stats-v1": spatialStatsRunner,
  "spatial-domains-v1": spatialDomainsRunner,
  "spatial-comm-v1": spatialCommRunner,
} as const;

const PREFIX: Record<(typeof LIVE_SPATIAL_EXPERT_IDS)[number], string> = {
  "spatial-tx-v1": "tx",
  "spatial-neighbors-v1": "neighbors",
  "spatial-stats-v1": "stats",
  "spatial-domains-v1": "domains",
  "spatial-comm-v1": "comm",
};

const BLOCKED: Record<string, string> = {
  "st-agent": "st-agent 是另一条工作流，本编排器不调用它。",
  "st-agent-v1": "st-agent 是另一条工作流，本编排器不调用它。",
  "spatial-deconv": "spatial-deconv 未作为本编排器的专家接通。",
  "spatial-deconv-v1": "spatial-deconv 未作为本编排器的专家接通。",
  squidpy: "squidpy 未安装。",
  spagcn: "SpaGCN 未安装。",
  commot: "COMMOT 未安装。",
  rctd: "RCTD 未安装。",
  spotlight: "SPOTlight 未安装。",
  cell2location: "cell2location 未安装。",
  stereoscope: "stereoscope 未安装。",
  scanpy: "scanpy 不是本编排器的入口。",
};

function requestedExperts(params: Record<string, unknown>): string[] | null {
  const raw = params.experts ?? params.delegate ?? params.delegateSku;
  if (Array.isArray(raw)) return raw.map((item) => String(item).trim()).filter(Boolean);
  if (typeof raw === "string" && raw.trim()) return raw.split(/[,;\s]+/).map((item) => item.trim()).filter(Boolean);
  return null;
}

export const spatialAgentRunner: RealRunner = {
  pipelineId: "spatial-agent-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "只编排已上线的空间专家" }],
  demoFiles: [
    { src: "data/demo/skus/spatial-grid/counts.tsv", dest: "counts.tsv" },
    { src: "data/demo/skus/spatial-grid/coords.tsv", dest: "coords.tsv" },
    { src: "data/demo/skus/spatial-grid/metadata.tsv", dest: "metadata.tsv" },
  ],
  async run(ctx) {
    const method = String(ctx.params.method ?? ctx.params.tool ?? "").trim().toLowerCase();
    if (method && (BLOCKED[method] || !["local", "experts"].includes(method))) {
      const reason = BLOCKED[method] || "该工具不在本编排器中。";
      throw new RunnerUserError(`spatial-agent-v1 请求了 ${method}，但工具缺失。${reason}作业失败，不返回占位结果。`);
    }
    const asked = requestedExperts(ctx.params);
    const chosen = asked ?? [...LIVE_SPATIAL_EXPERT_IDS];
    if (!chosen.length) throw new RunnerUserError("没有可调用的空间专家。");
    for (const id of chosen) {
      if (!isLiveSpatialExpert(id) || !(id in EXPERTS)) {
        throw new RunnerUserError(
          `${id} 不是已上线的空间专家。spatial-agent 只调用质控、邻域、自相关、结构域和邻近通讯，不调用 st-agent，也不调用未接通的反卷积。`,
        );
      }
    }
    const outputs: RunnerOutput[] = [];
    const notes: string[] = [];
    for (const id of chosen) {
      const runner = EXPERTS[id as keyof typeof EXPERTS];
      const result = await runner.run({
        pipelineId: id,
        workDir: ctx.workDir,
        params: {},
        inputs: ctx.inputs,
        log: (line) => ctx.log(line),
      });
      const prefix = PREFIX[id as keyof typeof PREFIX];
      for (const file of result.outputs) {
        outputs.push({
          ...file,
          id: `spatial-agent.${file.id}`,
          filename: `${prefix}__${file.filename}`,
        });
      }
      notes.push(`${id}: ${result.summary}`);
      ctx.log(`[spatial-agent] ${id} outputs=${result.outputs.length}`);
    }
    const rows = [
      ["hub", "spatial-agent-v1", "ran"],
      ...chosen.map((id) => ["expert", id, "ran"]),
      ["excluded", "st-agent-v1", "refused"],
      ["excluded", "spatial-deconv-v1", "refused"],
    ];
    outputs.push({
      id: "spatial-agent.plan",
      filename: "orchestration.tsv",
      kind: "table",
      contents: tsv(["role", "sku", "status"], rows),
    });
    outputs.push({
      id: "spatial-agent.manifest",
      filename: "orchestration.json",
      kind: "text",
      contents: JSON.stringify(
        {
          hub: "spatial-agent-v1",
          adapter: "local",
          experts: chosen,
          excluded: ["st-agent-v1", "spatial-deconv-v1"],
        },
        null,
        2,
      ) + "\n",
    });
    return {
      logs: [],
      summary: notes.join(" "),
      method: "按固定顺序调用已经接通的空间专家，并把每个专家的表加上前缀后一并返回。专家列表可以缩小，但不能换成未接通的工具。",
      limitations: "不调用 st-agent，也不调用 spatial-deconv、RCTD、SPOTlight、Squidpy、SpaGCN 或 COMMOT。请求这些工具时作业失败，不返回占位编排。",
      outputs,
    };
  },
};
