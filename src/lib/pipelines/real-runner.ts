import { spawnSync } from "child_process";
import { mkdir, writeFile } from "fs/promises";
import { join } from "path";

export class RunnerInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunnerInputError";
  }
}

export type ToolDep =
  | { kind: "node"; note: string }
  | { kind: "binary"; command: string; args?: string[]; hint: string }
  | { kind: "python-module"; module: string; hint: string }
  | { kind: "r-package"; package: string; hint: string };

export type Artifact = {
  id: string;
  filename: string;
  description: string;
  body: string | Buffer;
};

export type RunnerContext = {
  workDir: string;
  inDir: string;
  outDir: string;
  params: Record<string, unknown>;
  log: (line: string) => void;
};

export type RealRunner = {
  id: string;
  dependencies: ToolDep[];
  run: (ctx: RunnerContext) => Promise<{ report: string; artifacts: Artifact[] }>;
};

const registry = new Map<string, RealRunner>();

export function registerRunner(runner: RealRunner) {
  registry.set(runner.id, runner);
}

export function hasRealRunner(id: string): boolean {
  return registry.has(id);
}

export function listRealRunners(): string[] {
  return [...registry.keys()];
}

export function dependencyNotes(deps: ToolDep[]): string[] {
  const notes: string[] = [];
  for (const dep of deps) {
    if (dep.kind === "node") {
      notes.push(`node: ${dep.note}`);
      continue;
    }
    if (dep.kind === "binary") {
      const args = dep.args ?? ["--version"];
      const probe = spawnSync(dep.command, args, { encoding: "utf8", timeout: 15000 });
      if (probe.status !== 0) {
        throw new RunnerInputError(`缺少命令 \`${dep.command}\`。${dep.hint}`);
      }
      notes.push(`binary ${dep.command}: ok`);
    } else if (dep.kind === "python-module") {
      const probe = spawnSync("python3", ["-c", `import ${dep.module}`], { encoding: "utf8", timeout: 20000 });
      if (probe.status !== 0) {
        throw new RunnerInputError(`缺少 Python 模块 ${dep.module}。${dep.hint}`);
      }
      notes.push(`python ${dep.module}: ok`);
    } else if (dep.kind === "r-package") {
      const probe = spawnSync("Rscript", ["-e", `quit(status=if (requireNamespace("${dep.package}", quietly=TRUE)) 0 else 1)`], {
        encoding: "utf8",
        timeout: 30000,
      });
      if (probe.status !== 0) {
        throw new RunnerInputError(`缺少 R 包 ${dep.package}。${dep.hint}`);
      }
      notes.push(`R ${dep.package}: ok`);
    }
  }
  return notes;
}

export async function executeRealRunner(input: {
  pipelineId: string;
  workDir: string;
  params?: Record<string, unknown>;
  onLog?: (line: string) => void;
}): Promise<{ log: string }> {
  const runner = registry.get(input.pipelineId);
  if (!runner) throw new RunnerInputError(`pipeline ${input.pipelineId} 没有注册真实 runner。`);
  const lines: string[] = [`[runner] ${runner.id}`, `[runner] real in-process execution`];
  const log = (line: string) => {
    lines.push(line);
    input.onLog?.(line);
  };
  const outDir = join(input.workDir, "out");
  const inDir = join(input.workDir, "in");
  await mkdir(outDir, { recursive: true });
  try {
    const deps = dependencyNotes(runner.dependencies);
    for (const note of deps) log(`[dep] ${note}`);
    const result = await runner.run({
      workDir: input.workDir,
      inDir,
      outDir,
      params: input.params ?? {},
      log,
    });
    const artifacts = result.artifacts.filter((artifact) => artifact.filename !== "outputs.json");
    if (!artifacts.some((artifact) => artifact.filename === "result.tsv")) {
      throw new RunnerInputError("runner 没有写出 result.tsv，拒绝把空结果当成交付。");
    }
    for (const artifact of artifacts) {
      await writeFile(join(outDir, artifact.filename), artifact.body);
      log(`[out] ${artifact.id} -> ${artifact.filename}`);
    }
    const index = {
      schema: "biogenius.outputs/v1",
      pipelineId: runner.id,
      artifacts: artifacts.map((artifact) => ({
        id: artifact.id,
        path: artifact.filename,
        description: artifact.description,
        bytes: Buffer.byteLength(artifact.body),
      })),
    };
    const report = `${result.report.trim()}\n`;
    await writeFile(join(outDir, "REPORT.md"), report);
    await writeFile(join(outDir, "outputs.json"), JSON.stringify(index, null, 2) + "\n");
    log("[out] report -> REPORT.md");
    log("[out] index -> outputs.json");
    const text = lines.join("\n") + "\n";
    await writeFile(join(outDir, "task.log"), text);
    return { log: text };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`[error] ${message}`);
    const text = lines.join("\n") + "\n";
    await writeFile(join(outDir, "task.log"), text).catch(() => undefined);
    if (error instanceof RunnerInputError) throw error;
    throw new RunnerInputError(message);
  }
}
