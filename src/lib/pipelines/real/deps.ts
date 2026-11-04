import { access, stat } from "fs/promises";
import { statSync } from "fs";
import { isAbsolute, delimiter, join } from "path";
import { getRealRunner, listRealRunners } from "@/lib/pipelines/real/registry";
import type { DeclaredDep, RealRunner } from "@/lib/pipelines/real/types";

export type DepCheck = DeclaredDep & { ok: boolean; detail: string };

export function executableCandidates(command: string): string[] {
  if (isAbsolute(command) || /[\\/]/.test(command)) return [command];
  const exts =
    process.platform === "win32"
      ? (process.env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean)
      : [];
  const lower = command.toLowerCase();
  return (process.env.PATH || "")
    .split(delimiter)
    .filter(Boolean)
    .flatMap((dir) => [
      join(dir, command),
      ...exts
        .filter((ext) => !lower.endsWith(ext.toLowerCase()))
        .map((ext) => join(dir, command + ext)),
    ]);
}

/**
 * Resolve a command on PATH.
 *
 * This used to shell out to `which`, which does not exist on Windows: every
 * binary dependency came back "PATH 中没有 X" even when X was installed, so a
 * Windows checkout could never report a runner as ready. Resolve the PATH
 * ourselves instead (PATHEXT on Windows), which behaves the same everywhere and
 * does not depend on a shell utility.
 */
async function findExecutable(command: string): Promise<string | null> {
  for (const candidate of executableCandidates(command)) {
    try {
      if ((await stat(candidate)).isFile()) return candidate;
    } catch {
      // keep looking
    }
  }
  return null;
}

function findExecutableSync(command: string): string | null {
  for (const candidate of executableCandidates(command)) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // keep looking
    }
  }
  return null;
}

async function probe(dep: DeclaredDep): Promise<DepCheck> {
  if (dep.kind === "data") {
    const path = join(process.cwd(), dep.path || "");
    try {
      await access(path);
      return { ...dep, ok: true, detail: path };
    } catch {
      return { ...dep, ok: false, detail: `找不到 ${dep.path}` };
    }
  }
  if (dep.kind === "node") {
    return { ...dep, ok: true, detail: process.version };
  }
  const command = dep.command || "";
  if (!command) return { ...dep, ok: false, detail: "未声明可执行文件" };
  const found = await findExecutable(command);
  if (found) return { ...dep, ok: true, detail: found };
  return { ...dep, ok: false, detail: `PATH 中没有 ${command}` };
}

export async function auditRunnerDeps(runner: RealRunner): Promise<DepCheck[]> {
  const checks: DepCheck[] = [];
  for (const dep of runner.deps) checks.push(await probe(dep));
  return checks;
}

export async function auditRealRunnerDependencies(): Promise<DepCheck[]> {
  const all: DepCheck[] = [];
  const seen = new Set<string>();
  for (const runner of listRealRunners()) {
    for (const row of await auditRunnerDeps(runner)) {
      const key = `${row.kind}:${row.id}:${row.path || row.command || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push(row);
    }
  }
  return all;
}

export type DependencyNote = { kind: string; command?: string; hint?: string; note?: string };

/** Probe declared binaries. Missing required tools throw; Node builtins are noted. */
export function dependencyNotes(deps: DependencyNote[]): string[] {
  const notes: string[] = [];
  for (const dep of deps) {
    if (dep.kind === "node") {
      notes.push(`node: ${dep.note || "builtin"}`);
      continue;
    }
    if (dep.kind === "binary") {
      const command = dep.command || "";
      const found = findExecutableSync(command);
      if (!found) {
        throw new Error(`缺少 ${command}。${dep.hint || ""}`.trim());
      }
      notes.push(`${command}: ${found}`);
    }
  }
  return notes;
}

export async function assertRunnerReady(pipelineId: string): Promise<void> {
  const runner = getRealRunner(pipelineId);
  if (!runner) return;
  const missing = (await auditRunnerDeps(runner)).filter((d) => d.required && !d.ok);
  if (missing.length) {
    const { RunnerUserError } = await import("@/lib/pipelines/real/types");
    throw new RunnerUserError(
      `缺少运行依赖：${missing.map((d) => d.id).join("、")}。请按 docs/phase1-tianhe-deploy.md 安装。`,
    );
  }
}
