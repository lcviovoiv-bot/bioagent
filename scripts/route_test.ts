import { selectPipelineFromQuery } from "@/lib/agent/retrieve";
const q = "celltype 列我按细胞系配对因子处理（~ celltype + group），同意   显著阈值就用 padj < 0.05 且 |log2FC| > 1    富集做 GO+KEGG，加上 GSEA";
const r = selectPipelineFromQuery(q);
console.log("confirm-msg best:", r ? `${r.pipelineId} score=${r.score}` : "null");
const q2 = "airway bulk RNA-seq 差异表达，DESeq2，GO+KEGG+GSEA";
const r2 = selectPipelineFromQuery(q2);
console.log("bulk+GSEA best:", r2 ? `${r2.pipelineId} score=${r2.score}` : "null");
