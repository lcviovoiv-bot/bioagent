import { isFastqName } from "@/lib/pipelines/bulk-rnaseq-fastq";
import { heavyInProcessRefusal } from "@/lib/pipelines/real/budget";
import { findInput, tsv } from "@/lib/pipelines/real/tables";
import { RunnerUserError, type RealRunner, type RunnerContext, type RunnerOutput } from "@/lib/pipelines/real/types";
import { atacRunner, chipseqRunner, methylationRunner, mirnaRunner } from "@/lib/pipelines/real/runners/ngs";
import { wesRunner, wgsRunner } from "@/lib/pipelines/real/runners/variants";

const ASSAY = /wes|wgs|variant|mutect|germline|somatic|外显子|全基因组/i;

const CHILDREN: Record<string, RealRunner> = {
  "chipseq-v1": chipseqRunner,
  "atac-bulk-v1": atacRunner,
  "mirna-seq-v1": mirnaRunner,
  "methylation-v1": methylationRunner,
  "wes-v1": wesRunner,
  "wgs-v1": wgsRunner,
};

function assayText(params: Record<string, unknown>): string {
  return String(params.assay ?? params.kind ?? params.pipeline ?? "").toLowerCase();
}

export function routeNgsChild(params: Record<string, unknown>, inputs: Map<string, string>): { child: string; reason: string } {
  const assay = assayText(params);
  if (ASSAY.test(assay)) {
    if (/wes|外显子/.test(assay) && !/wgs|全基因组/.test(assay)) return { child: "wes-v1", reason: "assay" };
    return { child: "wgs-v1", reason: "assay" };
  }
  if (/chip|cut&tag|cuttag|cut-tag/.test(assay)) return { child: "chipseq-v1", reason: "assay" };
  if (/atac/.test(assay)) return { child: "atac-bulk-v1", reason: "assay" };
  if (/mirna|smallrna|small-rna|小rna/.test(assay)) return { child: "mirna-seq-v1", reason: "assay" };
  if (/methyl|wgbs|rrbs|beta/.test(assay)) return { child: "methylation-v1", reason: "assay" };
  if (/rna|fastq|scrna|单细胞/.test(assay)) {
    throw new RunnerUserError(
      "RNA / FASTQ / 单细胞请直接提交已接通的 bulk-rnaseq-v1、bulk-rnaseq-fastq-v1 或 scrna-seq-v1。本编排不在进程内跑比对。",
    );
  }
  if ([...inputs.keys()].some((name) => isFastqName(name))) {
    throw new RunnerUserError("检测到 FASTQ。比对请直接提交 bulk-rnaseq-fastq-v1，本编排不跑 STAR。");
  }
  if (findInput(inputs, ["peaks.narrowPeak", "peaks.bed", "chip.narrowPeak", "peaks.broadPeak"])) {
    return { child: "chipseq-v1", reason: "peaks" };
  }
  if (findInput(inputs, ["beta.tsv"])) return { child: "methylation-v1", reason: "beta.tsv" };
  if (findInput(inputs, ["mirna.tsv"])) return { child: "mirna-seq-v1", reason: "mirna.tsv" };
  if (findInput(inputs, ["accessibility.tsv"])) return { child: "atac-bulk-v1", reason: "accessibility.tsv" };
  throw new RunnerUserError(
    "没有可路由的已接通 SKU。支持峰表、ATAC 计数、miRNA 计数、甲基化 beta，以及已呼叫 VCF 的 WGS/WES。FASTQ 比对不在这里执行。",
  );
}

export const ngsAnalysisRunner: RealRunner = {
  pipelineId: "ngs-analysis-v1",
  deps: [{ id: "node", kind: "node", required: true, purpose: "把表级 NGS 输入路由到已接通的 runner" }],
  demoFiles: [
    { src: "data/demo/skus/chipseq-v1/peaks.narrowPeak", dest: "peaks.narrowPeak" },
    { src: "data/demo/skus/chipseq-v1/control.narrowPeak", dest: "control.narrowPeak" },
  ],
  async run(ctx) {
    const route = routeNgsChild(ctx.params, ctx.inputs);
    const child = CHILDREN[route.child];
    const refusal = heavyInProcessRefusal(route.child);
    const routeRow = tsv(
      ["child", "reason", "executed"],
      [[route.child, route.reason, refusal ? "refused" : "yes"]],
    );
    ctx.log(`[ngs] route=${route.child} reason=${route.reason} executed=${refusal ? "no" : "yes"}`);
    if (refusal) {
      throw new RunnerUserError(`已路由到 ${route.child}（${route.reason}）。${refusal}请单独提交该 SKU，本编排不在生产机上改跑它的表。`);
    }
    const childResult = await child.run(ctx satisfies RunnerContext);
    const outputs: RunnerOutput[] = [
      { id: "ngs.route", filename: "route.tsv", kind: "table", contents: routeRow },
      ...childResult.outputs,
    ];
    return {
      logs: childResult.logs,
      summary: `路由到 ${route.child}（依据 ${route.reason}）。${childResult.summary}`,
      method: `按 assay 或文件名选择已接通的表级 runner，然后执行它的同一结果合同。${childResult.method}`,
      limitations: `生产机里的 WGS/WES 只汇总已呼叫 VCF。FASTQ/BAM 的 BWA/GATK 在天河 wgs-v1 / wes-v1，不在这个进程里比对。生产机拒绝改跑重表，错误里会写出应提交的 SKU。${childResult.limitations}`,
      outputs,
    };
  },
};
