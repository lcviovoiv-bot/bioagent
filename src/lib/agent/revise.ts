export type FailedJobSnapshot = {
  id: string;
  pipelineId: string;
  error: string;
  logTail: string;
  params: Record<string, unknown>;
  sampleCount?: number;
};

export type RevisionProposal = {
  pipelineId: string;
  params: Record<string, unknown>;
  sampleCount: number;
  reason: string;
  fromJobId: string;
  stepsHint: string[];
};

const REVISE_RE =
  /失败|报错|日志|重试|再跑|再来一次|改参数|修订|修正|修一下|根据日志|retry|revise|failed/i;

export function isReviseIntent(query: string): boolean {
  return REVISE_RE.test(query);
}

export function diagnoseFailure(job: FailedJobSnapshot): RevisionProposal {
  const blob = `${job.error}\n${job.logTail}`;
  const params = { ...job.params };
  let sampleCount = job.sampleCount ?? 6;
  let reason = "已阅读任务日志，建议按修订参数重新确认后再跑。";
  const stepsHint: string[] = ["核对修订参数", "确认计划（才会预冻结）", "重新提交"];

  if (/每个分组至少 2 个样本/.test(blob)) {
    sampleCount = Math.max(6, sampleCount, 4);
    params.treatGroup = params.treatGroup || "treat";
    params.ctrlGroup = params.ctrlGroup || "ctrl";
    reason =
      "日志提示每个分组不足 2 个重复。已把样本数与 treat/ctrl 调回演示默认，请确认 metadata 分组后再次提交。";
  } else if (/metadata 需要 sample,group/.test(blob)) {
    reason = "metadata 缺少 sample,group 列。请上传标准 metadata 后再确认同一流程。";
  } else if (/counts 至少需要/.test(blob)) {
    reason = "counts 矩阵列不足。请上传 gene + 至少两列样本的 counts.tsv 后再确认。";
  } else if (/差异表需要 gene 与 log2FC/.test(blob)) {
    params.kind = "bar";
    reason = "火山图需要含 gene 与 log2FC 的差异表。已改为柱状图参数；若要做差异分析，请改走 Bulk RNA-Seq。";
    stepsHint.unshift("使用柱状图模板或改走 RNA-Seq");
  } else if (/unsupported pipeline|即将上线/.test(blob)) {
    reason = "该流程未开放或暂不可提交。请改用 Plot Agent 或 Bulk RNA-Seq。";
  }

  params.revisedFromJobId = job.id;
  params.revisionReason = reason;

  return {
    pipelineId: job.pipelineId,
    params,
    sampleCount,
    reason,
    fromJobId: job.id,
    stepsHint,
  };
}
