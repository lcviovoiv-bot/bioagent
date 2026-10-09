/**
 * Local catalog execution entry (historically "stub").
 *
 * Every SKU now goes through data-driven runners in local-analyze.ts so
 * confirm → run → download depends on staged/demo inputs, not fixed constants.
 */
import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { getPipeline } from "@/lib/pipelines/catalog";
import { organizeStubDelivery } from "@/lib/pipelines/delivery";
import { LOCAL_METHOD_NOTE, runCatalogLocalAnalysis } from "@/lib/pipelines/local-analyze";

function logLines(lines: string[], onLog?: (line: string) => void) {
  for (const line of lines) onLog?.(line);
  return lines.join("\n") + "\n";
}

const DEDICATED_FAIL_CLOSED = new Set(["wgs-v1", "wes-v1", "sandbox-96"]);

export async function runPipelineStub(input: {
  pipelineId: string;
  workDir: string;
  params?: Record<string, unknown>;
  onLog?: (line: string) => void;
}): Promise<{ log: string }> {
  if (DEDICATED_FAIL_CLOSED.has(input.pipelineId)) {
    throw new Error(
      `${input.pipelineId} 不走通用本地分析。WGS/WES 的比对和呼叫在天河 run_task.sh，本入口不跑。sandbox-96 只在交互队列分到 96 核且作业运行后写会话，否则失败。不会写占位成功报告。`,
    );
  }
  const pipe = getPipeline(input.pipelineId);
  const outDir = join(input.workDir, "out");
  await mkdir(outDir, { recursive: true });

  const lines = [
    `[local-analyze] ${pipe.name} (${pipe.id})`,
    `[local-analyze] credits=${pipe.priceCopy}`,
    `[local-analyze] domain=${pipe.domain}`,
  ];

  const result = await runCatalogLocalAnalysis({
    pipelineId: pipe.id,
    workDir: input.workDir,
    params: input.params,
    onLog: (l) => {
      lines.push(l);
      input.onLog?.(l);
    },
  });
  lines.push(result.log.trim());

  await organizeStubDelivery({
    outDir,
    pipelineId: pipe.id,
    pipelineName: pipe.name,
    priceCopy: pipe.priceCopy,
    note: "本地数据驱动分析结果：表格/图件由上传或演示输入计算生成。",
    methodNote: LOCAL_METHOD_NOTE,
  });

  const log = logLines(lines, input.onLog);
  await writeFile(join(outDir, "task.log"), log, "utf8");
  return { log };
}

/** @deprecated alias — kept for imports that still say stub */
export const runPipelineLocal = runPipelineStub;
