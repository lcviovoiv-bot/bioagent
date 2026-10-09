import { deconvolve } from "@/lib/analysis/multivariate";
import { refuseBlockedMethod } from "@/lib/pipelines/real/methods";
import { readMatrix, requireInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner } from "@/lib/pipelines/real/types";

const SPATIAL_BLOCKED: Record<string, string> = {
  rctd: "RCTD 需要 spatial-r，本步骤不调用 R。",
  spotlight: "SPOTlight 需要 spatial-r，本步骤不调用 R。",
  cell2location: "cell2location 未安装。",
  tangram: "Tangram 未安装。",
  spacexr: "spacexr 需要 spatial-r，本步骤不调用 R。",
};

const SPATIAL_ALLOWED = new Set(["", "nnls", "signature", "projection", "deconv", "mapping"]);

export const bulkBridgeRunner: RealRunner = {
  pipelineId: "bulk-bridge-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "签名矩阵上的非负最小二乘反卷积（小矩阵）" }],
  demoFiles: [
    { src: "data/demo/skus/bulk-bridge-v1/signature.tsv", dest: "signature.tsv" },
    { src: "data/demo/skus/bulk-bridge-v1/bulk.tsv", dest: "bulk.tsv" },
  ],
  async run(ctx) {
    const signatureText = ctx.inputs.get("signature.tsv");
    const bulkText = ctx.inputs.get("bulk.tsv");
    if (!signatureText || !bulkText) {
      throw new RunnerUserError("反卷积需要 signature.tsv（基因 × 细胞类型）和 bulk.tsv（基因 × 样本）。");
    }
    const signature = readMatrix(signatureText);
    const bulk = readMatrix(bulkText);
    if (signature.rowIds.length > 5_000 || signature.colIds.length > 40 || bulk.colIds.length > 200) {
      throw new RunnerUserError(
        `签名 ${signature.rowIds.length} 基因 × ${signature.colIds.length} 类型，bulk ${bulk.colIds.length} 个样本。进程内上限是 5000 × 40 类型、200 个样本。请提交到天河。`,
      );
    }
    const bulkRow = new Map(bulk.rowIds.map((id, index) => [id, index]));
    const genes = signature.rowIds.filter((id) => bulkRow.has(id));
    if (genes.length < 4) throw new RunnerUserError("签名和 bulk 共有的基因少于 4 个。");
    const matrix = genes.map((id) => signature.values[signature.rowIds.indexOf(id)]);
    const rows = bulk.colIds.map((sample, sampleIndex) => {
      const vector = genes.map((id) => bulk.values[bulkRow.get(id) as number][sampleIndex]);
      const fit = deconvolve(matrix, vector);
      return [sample, ...fit.fractions.map((value) => value.toFixed(4)), fit.rmse.toFixed(4)];
    });
    ctx.log(`[deconv] genes=${genes.length} types=${signature.colIds.length} samples=${bulk.colIds.length}`);
    const first = rows[0]?.slice(1, 1 + signature.colIds.length).join("/") || "";
    return {
      logs: [],
      summary: `用非负最小二乘把 ${bulk.colIds.length} 个 bulk 样本分解到 ${signature.colIds.join("、")}。第一个样本的比例：${first}。`,
      method: "在共有基因上对每个样本做非负最小二乘，再把系数归一成比例。这不是 RCTD、MuSiC 或 SPOTlight。",
      limitations: "生产环境在天河计算节点运行。进程内复算只接受小签名矩阵；更大的反卷积会被拒绝，避免在 1.9 GB 生产机上分配系数矩阵。",
      outputs: [
        {
          id: "deconv.fractions",
          filename: "fractions.tsv",
          kind: "table",
          contents: tsv(["sample", ...signature.colIds, "rmse"], rows),
        },
      ],
    };
  },
};

export const spatialDeconvRunner: RealRunner = {
  pipelineId: "spatial-deconv-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "spot × 签名的非负最小二乘投影（小矩阵）" }],
  demoFiles: [
    { src: "data/demo/skus/spatial-deconv-v1/signature.tsv", dest: "signature.tsv" },
    { src: "data/demo/skus/spatial-deconv-v1/counts.tsv", dest: "counts.tsv" },
  ],
  async run(ctx) {
    refuseBlockedMethod(ctx.params, SPATIAL_BLOCKED, SPATIAL_ALLOWED);
    const mode = String(ctx.params.mode || "deconv").trim().toLowerCase();
    if (SPATIAL_BLOCKED[mode] || !SPATIAL_ALLOWED.has(mode)) {
      const reason = SPATIAL_BLOCKED[mode] || "该模式不在签名投影里。";
      throw new RunnerUserError(`请求了 ${mode}，但工具缺失。${reason}作业失败，不返回占位结果。`);
    }
    const signatureText = requireInput(
      ctx.inputs,
      ["signature.tsv"],
      "空间签名投影需要 signature.tsv（基因 × 细胞类型）和 counts.tsv（基因 × spot）。",
    );
    const countsText = requireInput(
      ctx.inputs,
      ["counts.tsv", "matrix.tsv", "expression.tsv"],
      "空间签名投影需要 counts.tsv（基因 × spot）。没有签名矩阵时不会调用 RCTD 或 SPOTlight。",
    );
    const signature = readMatrix(signatureText.text);
    const spots = readMatrix(countsText.text);
    if (signature.rowIds.length > 5_000 || signature.colIds.length > 40 || spots.colIds.length > 2_000) {
      throw new RunnerUserError(
        `签名 ${signature.rowIds.length} 基因 × ${signature.colIds.length} 类型，spots ${spots.colIds.length} 个。进程内上限是 5000 × 40 类型、2000 个 spot。请提交到天河。`,
      );
    }
    const spotRow = new Map(spots.rowIds.map((id, index) => [id, index]));
    const genes = signature.rowIds.filter((id) => spotRow.has(id));
    if (genes.length < 4) throw new RunnerUserError("签名和空间表达共有的基因少于 4 个。");
    const matrix = genes.map((id) => signature.values[signature.rowIds.indexOf(id)]);
    const rows = spots.colIds.map((spot, spotIndex) => {
      const vector = genes.map((id) => spots.values[spotRow.get(id) as number][spotIndex]);
      const fit = deconvolve(matrix, vector);
      return { spot, fractions: fit.fractions, rmse: fit.rmse };
    });
    ctx.log(`[spatial-deconv] genes=${genes.length} types=${signature.colIds.length} spots=${spots.colIds.length} mode=${mode === "mapping" ? "mapping" : "deconv"}`);
    const outputs = [
      {
        id: "spatial.fractions",
        filename: "fractions.tsv",
        kind: "table" as const,
        contents: tsv(
          ["spot", ...signature.colIds, "rmse"],
          rows.map((row) => [row.spot, ...row.fractions.map((value) => value.toFixed(4)), row.rmse.toFixed(4)]),
        ),
      },
    ];
    if (mode === "mapping") {
      outputs.push({
        id: "spatial.assignment",
        filename: "assignments.tsv",
        kind: "table",
        contents: tsv(
          ["spot", "celltype", "fraction"],
          rows.map((row) => {
            let best = 0;
            for (let i = 1; i < row.fractions.length; i++) if (row.fractions[i] > row.fractions[best]) best = i;
            return [row.spot, signature.colIds[best], row.fractions[best].toFixed(4)];
          }),
        ),
      });
    }
    return {
      logs: [],
      summary: `用非负最小二乘把 ${spots.colIds.length} 个 spot 投影到 ${signature.colIds.join("、")}。`,
      method:
        mode === "mapping"
          ? "在共有基因上对每个 spot 做非负最小二乘，再把最大比例写成细胞类型赋值。这是签名投影，不是 Tangram 或最优传输。"
          : "在共有基因上对每个 spot 做非负最小二乘，再把系数归一成比例。这不是 RCTD、SPOTlight 或 cell2location。",
      limitations:
        "请求 RCTD / SPOTlight / cell2location / Tangram 时作业失败：spatial-r 没有接到本脚本，也不会用 NNLS 冒充这些工具。生产提交到天河；进程内只复算小签名。",
      outputs,
    };
  },
};
