import { mkdir, readdir, readFile, stat, writeFile } from "fs/promises";
import { join } from "path";
import { getPipeline } from "@/lib/pipelines/catalog";
import { assertInputBudget, maxInputBytes } from "@/lib/pipelines/real/budget";
import { auditRunnerDeps } from "@/lib/pipelines/real/deps";
import { isGpuWeightSku } from "@/lib/pipelines/real/gpu-weight-ids";
import { isHeavyTianheRunner } from "@/lib/pipelines/real/ids";
import { getRealRunner } from "@/lib/pipelines/real/registry";
import { RunnerUserError, type RunnerOutput } from "@/lib/pipelines/real/types";

export function userFacingAdapterError(logTail: string): string | null {
  const lines = logTail.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].startsWith("[user] ")) return lines[i].slice("[user] ".length);
  }
  return null;
}

export async function executeRealRunner(input: {
  pipelineId: string;
  workDir: string;
  params?: Record<string, unknown>;
  onLog?: (line: string) => void;
}): Promise<{ log: string }> {
  const runner = getRealRunner(input.pipelineId);
  if (!runner) throw new RunnerUserError(`没有 ${input.pipelineId} 的真实 runner`);
  const pipe = getPipeline(input.pipelineId);
  const depErrors = await auditRunnerDeps(runner);
  const missing = depErrors.filter((d) => d.required && !d.ok);
  if (missing.length) {
    throw new RunnerUserError(
      `缺少运行依赖：${missing.map((d) => `${d.id}（${d.detail}）`).join("；")}。请按 docs/phase1-tianhe-deploy.md 安装后再提交。`,
    );
  }
  const inDir = join(input.workDir, "in");
  const names = await readdir(inDir).catch(() => [] as string[]);
  const inputs = new Map<string, string>();
  const loaded: { name: string; bytes: number; text: string }[] = [];
  const byteCap = maxInputBytes(input.pipelineId);
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const path = join(inDir, name);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) continue;
    if (info.size > byteCap) {
      throw new RunnerUserError(
        `输入超过生产机内存上限（约 1.9 GB）：${name} 为 ${info.size} 字节，${input.pipelineId} 的单文件上限是 ${byteCap} 字节。请缩小输入；矩阵类分析请提交到天河。`,
      );
    }
    const text = await readFile(path, "utf8").catch(() => "");
    if (!text) continue;
    inputs.set(name, text);
    loaded.push({ name, bytes: info.size, text });
  }
  assertInputBudget(input.pipelineId, loaded);
  const logs: string[] = [`[real] ${pipe.id} ${pipe.name}`];
  const log = (line: string) => {
    logs.push(line);
    input.onLog?.(line);
  };
  const result = await runner.run({
    pipelineId: input.pipelineId,
    workDir: input.workDir,
    params: input.params ?? {},
    inputs,
    log,
  });
  logs.push(...result.logs.filter((l) => !logs.includes(l)));
  const outDir = join(input.workDir, "out");
  await mkdir(outDir, { recursive: true });
  const indexed: { id: string; path: string; kind: string; bytes: number }[] = [];
  for (const file of result.outputs) {
    await writeFile(join(outDir, file.filename), file.contents, "utf8");
    indexed.push({
      id: file.id,
      path: file.filename,
      kind: file.kind,
      bytes: Buffer.byteLength(file.contents, "utf8"),
    });
    log(`[out] ${file.id} -> ${file.filename}`);
  }
  const outputsJson = JSON.stringify(
    { pipelineId: pipe.id, runner: "server-real", outputs: indexed.map(({ id, path, kind }) => ({ id, path, kind })) },
    null,
    2,
  );
  await writeFile(join(outDir, "outputs.json"), outputsJson + "\n", "utf8");
  const where = isGpuWeightSku(pipe.id)
    ? "外部 GPU 程序的真实输出（本机 BIOGENIUS_GPU_IN_PROCESS=1，或天河 GPU 分区）。缺程序、权重或设备则失败，不写占位序列或 Foundation-lite 标签"
    : isHeavyTianheRunner(pipe.id)
      ? "真实统计（生产提交到天河 yhbatch；本地或测试复算同一结果合同，不是占位结果）"
      : "真实统计（生产机进程内计算，输入超过规模上限会拒绝；不是占位结果）";
  const report = renderReport(pipe.name, pipe.id, pipe.priceCopy, where, result.summary, result.method, result.limitations, result.outputs);
  await writeFile(join(outDir, "REPORT.md"), report, "utf8");
  const manifest = [
    "id\tpath\tkind\tbytes",
    ...indexed.map((row) => `${row.id}\t${row.path}\t${row.kind}\t${row.bytes}`),
    `report\tREPORT.md\ttext\t${Buffer.byteLength(report, "utf8")}`,
    `index\toutputs.json\ttext\t${Buffer.byteLength(outputsJson, "utf8")}`,
  ].join("\n");
  await writeFile(join(outDir, "MANIFEST.tsv"), manifest + "\n", "utf8");
  const logText = logs.join("\n") + "\n";
  await writeFile(join(outDir, "task.log"), logText, "utf8");
  return { log: logText };
}

function renderReport(
  name: string,
  id: string,
  priceCopy: string,
  where: string,
  summary: string,
  method: string,
  limitations: string,
  outputs: RunnerOutput[],
): string {
  const files = outputs.map((o) => `- \`${o.filename}\`（id: \`${o.id}\`，${o.kind}）`).join("\n");
  return `# ${name}

- pipeline: \`${id}\`
- 积分: ${priceCopy}
- 计算: ${where}

## 结果摘要

${summary.trim()}

## 方法

${method.trim()}

## 局限

${limitations.trim()}

## 产物

${files}
- \`outputs.json\`（id: \`index\`）
- \`task.log\`（id: \`log\`）
- \`REPORT.md\`（id: \`report\`）
`;
}
