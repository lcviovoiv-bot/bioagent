import { readFile } from "fs/promises";
import { join } from "path";
import { refuseBlockedMethod } from "@/lib/pipelines/real/methods";
import { headerIndex, parseTable, readMatrix, requireInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner } from "@/lib/pipelines/real/types";

const SIGNATURES = "data/genesets/immune_signatures.tsv";

const BLOCKED: Record<string, string> = {
  cibersort: "CIBERSORTx 需要 external_db 凭证，本步骤不调用该服务。",
  cibersortx: "CIBERSORTx 需要 external_db 凭证，本步骤不调用该服务。",
  xcell: "xCell 需要 external_db 凭证，本步骤不调用该服务。",
  epic: "EPIC 需要 external_db 凭证，本步骤不调用该服务。",
  quantiseq: "quanTIseq 需要 external_db 凭证，本步骤不调用该服务。",
  "mcp-counter": "MCP-counter 模型不在本步骤。",
};

async function loadSignatures(override: string | undefined): Promise<Map<string, string[]>> {
  const text = override ?? (await readFile(join(process.cwd(), SIGNATURES), "utf8").catch(() => ""));
  if (!text.trim()) {
    throw new RunnerUserError("缺少免疫签名表。不会调用 CIBERSORTx，也不会返回假的细胞比例。");
  }
  const table = parseTable(text);
  const sigI = headerIndex(table.header, ["signature", "set", "celltype"]);
  const geneI = headerIndex(table.header, ["gene", "symbol"]);
  if (sigI < 0 || geneI < 0) throw new RunnerUserError("免疫签名表需要 signature 与 gene 列。");
  const signatures = new Map<string, string[]>();
  for (const row of table.rows) {
    const name = row[sigI];
    const gene = row[geneI]?.toUpperCase();
    if (!name || !gene) continue;
    signatures.set(name, [...(signatures.get(name) || []), gene]);
  }
  if (signatures.size < 2) throw new RunnerUserError("免疫签名少于 2 组，无法比较 hot/cold。");
  return signatures;
}

export const tmeImmuneRunner: RealRunner = {
  pipelineId: "tme-immune-v1",
  deps: [
    { id: "node", kind: "node", required: true, purpose: "离线免疫签名均值与 hot/cold" },
    { id: "immune-signatures", kind: "data", required: true, path: SIGNATURES, purpose: "精选 Cytotoxic / Treg / TAM 基因，不是 CIBERSORTx 矩阵" },
  ],
  demoFiles: [{ src: "data/demo/skus/tme-immune-v1/counts.tsv", dest: "counts.tsv" }],
  async run(ctx) {
    refuseBlockedMethod(ctx.params, BLOCKED);
    const counts = requireInput(
      ctx.inputs,
      ["counts.tsv", "expression.tsv", "matrix.tsv"],
      "免疫刻画需要基因×样本表达矩阵。CIBERSORTx / xCell / EPIC 不在本步骤。",
    );
    const uploaded = ctx.inputs.get("signatures.tsv") || ctx.inputs.get("immune_signatures.tsv");
    const signatures = await loadSignatures(uploaded);
    const matrix = readMatrix(counts.text);
    if (matrix.colIds.length < 1) throw new RunnerUserError("表达矩阵没有样本列。");
    const geneAt = new Map(matrix.rowIds.map((gene, index) => [gene.toUpperCase(), index]));
    const used = new Map<string, string[]>();
    for (const [name, genes] of signatures) {
      const hit = genes.filter((gene) => geneAt.has(gene));
      if (hit.length) used.set(name, hit);
    }
    if (!used.has("Cytotoxic") || !used.has("TAM")) {
      throw new RunnerUserError("矩阵里对不上 Cytotoxic 或 TAM 签名基因。请检查基因符号，不会改用 CIBERSORTx。");
    }
    const names = [...used.keys()];
    const rows = matrix.colIds.map((sample, j) => {
      const scores = names.map((name) => {
        const genes = used.get(name) as string[];
        const mean = genes.reduce((sum, gene) => sum + Math.log1p(matrix.values[geneAt.get(gene) as number][j]), 0) / genes.length;
        return mean;
      });
      const cytotoxic = scores[names.indexOf("Cytotoxic")];
      const tam = scores[names.indexOf("TAM")];
      const phenotype = cytotoxic >= tam ? "immune_hot" : "immune_cold";
      return [sample, ...scores.map((value) => value.toFixed(4)), phenotype];
    });
    ctx.log(`[tme] samples=${rows.length} signatures=${names.join("/")}`);
    const hot = rows.filter((row) => row[row.length - 1] === "immune_hot").length;
    return {
      logs: [],
      summary: `${rows.length} 个样本里 ${hot} 个 immune_hot、${rows.length - hot} 个 immune_cold。比较的是 Cytotoxic 与 TAM 的签名均值。`,
      method: "对每个样本取签名基因的 log1p 均值。Cytotoxic ≥ TAM 记为 immune_hot，否则 immune_cold。",
      limitations:
        "不是 CIBERSORTx、xCell、EPIC 或 quanTIseq。请求这些工具时作业失败，不读取 external_db 凭证，也不返回假的细胞比例。签名是精选基因，不是全血反卷积。",
      outputs: [
        {
          id: "tme.phenotype",
          filename: "immune_phenotype.tsv",
          kind: "table",
          contents: tsv(["sample", ...names, "phenotype"], rows),
        },
      ],
    };
  },
};
