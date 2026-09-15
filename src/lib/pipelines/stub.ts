import { mkdir, readFile, writeFile } from "fs/promises";
import { join } from "path";
import { getPipeline, tianheBadgeLabel } from "@/lib/pipelines/catalog";
import { runPlot } from "@/lib/plot/run";

function logLines(lines: string[], onLog?: (line: string) => void) {
  for (const line of lines) onLog?.(line);
  return lines.join("\n") + "\n";
}

async function writeGenericTable(outDir: string, pipelineId: string) {
  const header = "item\tmetric\tvalue\n";
  const rows = [
    `${pipelineId}\tstatus\tplaceholder_ok`,
    `${pipelineId}\tn_features\t128`,
    `${pipelineId}\tn_samples\t6`,
  ];
  await writeFile(join(outDir, "result.tsv"), header + rows.join("\n") + "\n", "utf8");
}

async function writeEnrichment(outDir: string) {
  const tsv = `term\tsource\tpadj\tgenes
GO:0006915\tGO_BP\t1.2e-4\tBax,Bcl2
hsa04115\tKEGG\t3.4e-3\tp53,Mdm2
R-HSA-109606\tReactome\t8.1e-3\tCasp3,Casp9
`;
  await writeFile(join(outDir, "result.tsv"), tsv, "utf8");
}

async function writeScrna(outDir: string) {
  const tsv = `barcode\tcluster\tcelltype
AAACCTG1\t0\tT_cell
AAACCTG2\t1\tMonocyte
AAACCTG3\t0\tT_cell
AAATGCC1\t2\tB_cell
`;
  await writeFile(join(outDir, "result.tsv"), tsv, "utf8");
}

export async function runPipelineStub(input: {
  pipelineId: string;
  workDir: string;
  params?: Record<string, unknown>;
  onLog?: (line: string) => void;
}): Promise<{ log: string }> {
  const pipe = getPipeline(input.pipelineId);
  const outDir = join(input.workDir, "out");
  await mkdir(outDir, { recursive: true });

  const lines = [
    `[stub] ${pipe.name} (${pipe.id})`,
    `[stub] requiresTianhe=${pipe.requiresTianhe} badge=${tianheBadgeLabel(pipe.requiresTianhe)}`,
    `[stub] phase=${pipe.phase} price=${pipe.priceCopy}`,
  ];
  if (pipe.requiresTianhe === "tianhe") {
    lines.push("[tianhe] 天河 yhbatch 模板预留，本期以本地/模拟占位结果交付，非完整科学流程");
  } else if (pipe.requiresTianhe === "hybrid") {
    lines.push("[hybrid] 本地步骤已跑通；重计算/FASTQ 比对仍为天河占位");
  } else {
    lines.push("[local] 本地禁网沙箱占位执行");
  }

  if (pipe.id === "plot-pro-v1") {
    const src = join(input.workDir, "in", "table.tsv");
    const text = await readFile(src, "utf8").catch(async () =>
      readFile(join(process.cwd(), "data/demo/deg.tsv"), "utf8"),
    );
    const plot = await runPlot({
      kind: (input.params?.kind as "volcano" | "pca" | "bar") || "volcano",
      sourceText: text,
      outDir,
      title: "智生 · 发表级图版（占位）",
    });
    lines.push(plot.log.trim());
    lines.push("[plot-pro] 已叠加组图占位注记");
  } else if (pipe.id === "enrichment-v1") {
    await writeEnrichment(outDir);
    lines.push("[enrichment] wrote GO/KEGG/Reactome placeholder table");
  } else if (pipe.id === "scrna-seq-v1") {
    await writeScrna(outDir);
    lines.push("[scrna] wrote cluster placeholder (非 Cell Ranger 真值)");
  } else {
    await writeGenericTable(outDir, pipe.id);
    lines.push("[stub] wrote result.tsv placeholder");
  }

  const report = `# ${pipe.name}

- pipeline: \`${pipe.id}\`
- 执行模式: ${tianheBadgeLabel(pipe.requiresTianhe)}（占位）
- 价格: ${pipe.priceCopy}

本期交付为产品路径占位结果，不代表完整生产级生信准确性。
`;
  await writeFile(join(outDir, "report.md"), report, "utf8");
  const log = logLines(lines, input.onLog);
  await writeFile(join(outDir, "task.log"), log, "utf8");
  return { log };
}
