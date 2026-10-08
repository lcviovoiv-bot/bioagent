import { mkdir, readFile, readdir, writeFile } from "fs/promises";
import { join } from "path";
import { comingSoonSubmissionMessage, getPipeline, stubProductionSubmissionAllowed } from "@/lib/pipelines/catalog";
import { executeRealRunner, hasRealRunner } from "@/lib/pipelines/real-runner";
import "@/lib/pipelines/runners/phase1";
import {
  NGS_EXPERT_IDS,
  SPATIAL_PIPELINE_ORDER,
  TME_EXPERT_IDS,
} from "@/lib/pipelines/analysis-chain";
import { isFastqName, runBulkRnaseqFastqLocal } from "@/lib/pipelines/bulk-rnaseq-fastq";
import { organizeStubDelivery } from "@/lib/pipelines/delivery";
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

async function writeOrchestration(
  outDir: string,
  hubId: string,
  experts: readonly string[],
  // Free-form orchestration metadata: spread verbatim into orchestration.json,
  // so allow non-string scalars (the optional flags below are boolean/undefined).
  extra: Record<string, string | number | boolean | undefined> = {},
) {
  const plan = {
    hub: hubId,
    experts: [...experts],
    adapter: "local",
    tianhe: false,
    ...extra,
  };
  await writeFile(join(outDir, "orchestration.json"), JSON.stringify(plan, null, 2) + "\n", "utf8");
  const rows = ["node\trole\n", `${hubId}\thub\n`, ...experts.map((id) => `${id}\texpert\n`)];
  await writeFile(join(outDir, "result.tsv"), rows.join(""), "utf8");
}

export async function runPipelineStub(input: {
  pipelineId: string;
  workDir: string;
  params?: Record<string, unknown>;
  onLog?: (line: string) => void;
}): Promise<{ log: string }> {
  if (hasRealRunner(input.pipelineId)) {
    return executeRealRunner(input);
  }
  if (!stubProductionSubmissionAllowed()) {
    throw new Error(comingSoonSubmissionMessage(input.pipelineId));
  }
  const pipe = getPipeline(input.pipelineId);
  const outDir = join(input.workDir, "out");
  await mkdir(outDir, { recursive: true });

  const lines = [
    `[stub] ${pipe.name} (${pipe.id})`,
    `[stub] credits=${pipe.priceCopy}`,
    `[stub] domain=${pipe.domain}`,
  ];

  if (pipe.id === "plot-pro-v1") {
    const src = join(input.workDir, "in", "table.tsv");
    const text = await readFile(src, "utf8").catch(async () =>
      readFile(join(process.cwd(), "data/demo/deg.tsv"), "utf8"),
    );
    const plot = await runPlot({
      kind: (input.params?.kind as "volcano" | "pca" | "bar") || "volcano",
      sourceText: text,
      outDir,
    });
    lines.push(plot.log.trim());
    lines.push("[plot-pro] 图件仅含坐标轴与数据，不含产品水印");
  } else if (pipe.id === "enrichment-v1") {
    await writeEnrichment(outDir);
    lines.push("[enrichment] wrote GO/KEGG/Reactome placeholder table");
  } else if (pipe.id === "scrna-seq-v1") {
    await writeScrna(outDir);
    lines.push("[scrna] wrote cluster placeholder (非 Cell Ranger 真值)");
  } else if (pipe.id === "ngs-analysis-v1") {
    await writeOrchestration(outDir, pipe.id, NGS_EXPERT_IDS, { human_wgs_wes: "blocked" });
    lines.push("[ngs] orchestration → FASTQ local / bulk / scrna; human WGS/WES blocked");
    const inDir = join(input.workDir, "in");
    const names = await readdir(inDir).catch(() => [] as string[]);
    if (names.some(isFastqName)) {
      const fq = await runBulkRnaseqFastqLocal({
        workDir: input.workDir,
        onLog: (l) => lines.push(l),
      });
      lines.push(fq.log.trim());
      lines.push("[ngs] delegated FASTQ lite to bulk-rnaseq-fastq-v1 adapter");
    }
  } else if (pipe.id === "bulk-bridge-v1") {
    const mode = String(input.params?.mode || "deconv");
    const tsv =
      mode === "trajblend"
        ? `timepoint\tn_cells\tstatus
t0\t40\treference
t_mid\t24\tinterpolated_placeholder
t1\t40\treference
`
        : `celltype\tfraction
T_cell\t0.31
Monocyte\t0.22
B_cell\t0.18
Fibroblast\t0.29
`;
    await writeFile(join(outDir, "result.tsv"), tsv, "utf8");
    lines.push(`[bulk-bridge] mode=${mode}`);
  } else if (pipe.id === "spatial-agent-v1" || pipe.id === "st-agent-v1") {
    const experts = SPATIAL_PIPELINE_ORDER.map((s) => s.sku).filter((id, i, arr) => arr.indexOf(id) === i);
    const parentHub = String(input.params?.parentHub || "");
    const isSt = pipe.id === "st-agent-v1";
    await writeOrchestration(outDir, pipe.id, experts, {
      order: SPATIAL_PIPELINE_ORDER.map((s) => `${s.step}:${s.sku}`).join(" > "),
      spatial_r_deconv: "spatial-deconv-v1",
      runtime: "env-biomni",
      parentHub: isSt ? parentHub || "spatial-agent-v1" : undefined,
      hypothesis_synthesis: !isSt && Boolean(input.params?.hypothesisSynthesis),
      codegen: isSt ? "STAgent" : undefined,
      delegateSku: isSt ? "st-agent-v1" : undefined,
    });
    lines.push(
      isSt
        ? `[st-agent-v1] ST workflow codegen under ${parentHub || "spatial-agent-v1"} umbrella`
        : `[spatial-agent-v1] hypothesis + expert orchestration io>preprocess>neighbors>stats>domains>viz/comm`,
    );
  } else if (pipe.id === "spatial-deconv-v1") {
    const tsv = `spot\tT_cell\tMonocyte\tB_cell
spotA\t0.4\t0.3\t0.3
spotB\t0.2\t0.5\t0.3
spotC\t0.1\t0.2\t0.7
`;
    await writeFile(join(outDir, "result.tsv"), tsv, "utf8");
    lines.push("[spatial-deconv] spatial-r RCTD/SPOTlight placeholder");
  } else if (pipe.id === "spatial-neighbors-v1") {
    const tsv = `spot\tneighbor\tedge_type\tdistance
spotA\tspotB\tknn\t1.0
spotA\tspotC\tdelaunay\t1.4
spotB\tspotC\tradius\t0.8
`;
    await writeFile(join(outDir, "result.tsv"), tsv, "utf8");
    lines.push("[spatial-neighbors] sc-base kNN/Delaunay/radius graph (hybrid stub)");
  } else if (pipe.id === "spatial-stats-v1") {
    const tsv = `feature\tmoran_i\tgeary_c\tp_value
CD3D\t0.42\t0.31\t0.001
MS4A1\t0.28\t0.44\t0.02
COL1A1\t0.55\t0.22\t0.0004
`;
    await writeFile(join(outDir, "result.tsv"), tsv, "utf8");
    lines.push("[spatial-stats] sc-base Moran/Geary spatial autocorrelation (hybrid stub)");
  } else if (pipe.id === "spatial-domains-v1") {
    const tsv = `spot\tdomain\tn_neighbors
spotA\ttumor_core\t6
spotB\tstroma\t5
spotC\timmune_niche\t7
`;
    await writeFile(join(outDir, "result.tsv"), tsv, "utf8");
    lines.push("[spatial-domains] sc-base expression+neighborhood domains (hybrid stub)");
  } else if (pipe.id === "spatial-comm-v1") {
    const tsv = `sender\treceiver\tligand\treceptor\tscore
T_cell\tMacrophage\tIFNG\tIFNGR1\t0.71
Fibroblast\tT_cell\tCXCL12\tCXCR4\t0.58
`;
    await writeFile(join(outDir, "result.tsv"), tsv, "utf8");
    lines.push("[spatial-comm] sc-base ligand–receptor + neighborhood (hybrid stub)");
  } else if (pipe.id === "sc-annotation-v1") {
    const tsv = `barcode\tcelltype\tlayer\tbackend
AAACCTG1\tT_cell\treference\tCellTypist
AAACCTG2\tMonocyte\treference\tSingleR
AAATGCC1\tB_cell\treference\tAzimuth
`;
    await writeFile(join(outDir, "result.tsv"), tsv, "utf8");
    lines.push("[sc-annotation] reference layer CellTypist/SingleR/Azimuth/scPred (network for CellTypist models)");
  } else if (pipe.id === "sc-cellagent-v1") {
    await writeFile(join(outDir, "result.tsv"), "barcode\tcellagent_label\nAAACCTG1\tT_cell\n", "utf8");
    lines.push("[sc-cellagent] CellAgent layer; not CellTypist reference");
  } else if (pipe.id === "sc-foundation-v1") {
    await writeFile(join(outDir, "result.tsv"), "barcode\tfoundation_label\nAAACCTG1\tT_cell\n", "utf8");
    lines.push("[sc-foundation] Phase 4 GPU path placeholder; not mixed with CellTypist install");
  } else if (pipe.id === "tooluniverse-bus-v1") {
    await writeOrchestration(outDir, pipe.id, ["scrna-seq-v1", "spatial-tx-v1"], { role: "bus_not_scanpy" });
    lines.push("[tooluniverse] bus only; lower priority than atomic skills");
  } else if (pipe.id === "tme-immune-v1") {
    const chainSteps = Array.isArray(input.params?.chainSteps)
      ? (input.params!.chainSteps as { sku: string }[])
      : null;
    const experts = chainSteps?.length
      ? [...new Set(chainSteps.map((s) => s.sku))]
      : TME_EXPERT_IDS;
    const chainStepCount = chainSteps?.length;
    await writeOrchestration(outDir, pipe.id, experts, {
      phenotype: "immune_hot_placeholder",
      chainTemplateId:
        typeof input.params?.chainTemplateId === "string" ? input.params.chainTemplateId : undefined,
      chainStepCount: typeof chainStepCount === "number" ? chainStepCount : undefined,
    });
    const tsv = `sample\tCD8\tTreg\tTAM\tphenotype
S1\t0.18\t0.04\t0.11\thot_placeholder
S2\t0.03\t0.09\t0.22\tcold_placeholder
`;
    await writeFile(join(outDir, "immune.tsv"), tsv, "utf8");
    lines.push("[tme] bulk + scrna + spatial expert chain placeholder");
  } else {
    await writeGenericTable(outDir, pipe.id);
    lines.push("[stub] wrote result.tsv placeholder");
  }

  await organizeStubDelivery({
    outDir,
    pipelineId: pipe.id,
    pipelineName: pipe.name,
    priceCopy: pipe.priceCopy,
    note: "本期交付为产品路径占位结果，不代表完整生产级生信准确性。",
  });

  const log = logLines(lines, input.onLog);
  await writeFile(join(outDir, "task.log"), log, "utf8");
  return { log };
}
