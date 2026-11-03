import { mkdir, readFile, writeFile } from "fs/promises";
import { join } from "path";
import { formatDegTsv, parseCounts, parseMeta, runDeseqLike } from "@/lib/pipelines/deseq";
import { volcanoSvg } from "@/lib/plot/run";

export async function runBulkRnaseqLocal(input: {
  workDir: string;
  countsPath?: string;
  metaPath?: string;
  treatGroup?: string;
  ctrlGroup?: string;
  onLog?: (line: string) => void;
}) {
  const log = (line: string) => input.onLog?.(line);
  const out = join(input.workDir, "out");
  await mkdir(out, { recursive: true });
  log("[qc] skip FASTQ QC — 演示入口为 counts 矩阵直入");
  log("[align] skip HISAT2 — 比对模板见 pipelines/submit_rna_seq.yhbatch.sh");
  log("[count] using uploaded / demo count matrix");

  const countsText = await readFile(
    /*turbopackIgnore: true*/ input.countsPath || join(input.workDir, "in", "counts.tsv"),
    "utf8",
  );
  const metaText = await readFile(
    /*turbopackIgnore: true*/ input.metaPath || join(input.workDir, "in", "metadata.tsv"),
    "utf8",
  );
  const counts = parseCounts(countsText);
  const meta = parseMeta(metaText);
  const groups = [...new Set(meta.map((m) => m.group))];
  const treat = input.treatGroup || groups[1] || groups[0];
  const ctrl = input.ctrlGroup || groups[0];
  log(`[deseq] treat=${treat} ctrl=${ctrl} genes=${counts.genes.length} samples=${counts.samples.length}`);
  const deg = runDeseqLike(counts, meta, treat, ctrl);
  await writeFile(join(out, "deg.tsv"), formatDegTsv(deg));
  await writeFile(join(out, "volcano.svg"), volcanoSvg(deg));
  const sig = deg.filter((d) => d.padj < 0.05 && Math.abs(d.log2FC) >= 1);
  const report = `# Bulk RNA-Seq 报告（智生云算演示）

- 对照：${ctrl}
- 处理：${treat}
- 基因数：${deg.length}
- |log2FC|≥1 且 padj<0.05：${sig.length}

## Top 10

${deg
  .slice(0, 10)
  .map((d) => `- ${d.gene}: log2FC=${d.log2FC.toFixed(2)} padj=${d.padj.toExponential(2)}`)
  .join("\n")}
`;
  await writeFile(join(out, "report.md"), report);
  log("[report] wrote deg.tsv volcano.svg report.md");
  return { outDir: out, sigCount: sig.length };
}
