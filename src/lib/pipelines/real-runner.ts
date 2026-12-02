import { spawnSync } from "child_process";
import { executeRealRunner as executeLiveRunner } from "@/lib/pipelines/real/framework";
import {
  hasRealRunner as liveHasRealRunner,
  listRealRunners as liveListRealRunners,
} from "@/lib/pipelines/real/registry";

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

/** Ids passed to the deprecated registerRunner() API. Nothing reads this as a registry. */
const unregistered = new Set<string>();

/**
 * @deprecated The live registry is `@/lib/pipelines/real/registry`. This only
 * records the id and warns; it no longer makes a runner dispatchable.
 */
export function registerRunner(runner: RealRunner) {
  if (unregistered.has(runner.id)) return;
  unregistered.add(runner.id);
  if (process.env.NODE_ENV !== "production") {
    console.warn(
      `[pipelines] registerRunner() is deprecated — "${runner.id}" must be registered via defineRunner in real/registry.ts`,
    );
  }
}

/** Ids seen by the deprecated registerRunner() API, for diagnostics and tests. */
export function unregisteredIds(): string[] {
  return [...unregistered];
}

export function hasRealRunner(id: string): boolean {
  return liveHasRealRunner(id);
}

export function listRealRunners(): string[] {
  return liveListRealRunners().map((runner) => runner.pipelineId);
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

/** @deprecated Delegate to the live framework so a wrong-module import still works. */
export async function executeRealRunner(input: {
  pipelineId: string;
  workDir: string;
  params?: Record<string, unknown>;
  onLog?: (line: string) => void;
}): Promise<{ log: string }> {
  return executeLiveRunner(input);
}
