import { deconvolve } from "@/lib/analysis/multivariate";
import { readMatrix, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner } from "@/lib/pipelines/real/types";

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
