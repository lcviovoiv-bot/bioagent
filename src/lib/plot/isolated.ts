import { spawn } from "child_process";
import { mkdir } from "fs/promises";
import { createRequire } from "module";
import { join } from "path";
import { assertInside } from "@/lib/files";
import { runPlot, type PlotKind } from "@/lib/plot/run";

const PLOT_TIMEOUT_MS = 120_000;

export async function runPlotIsolated(input: {
  workDir: string;
  kind: PlotKind;
  sourceText: string;
  outDir?: string;
  title?: string;
}): Promise<{ file: string; log: string }> {
  const workDir = assertInside(input.workDir, input.workDir);
  const outDir = assertInside(workDir, input.outDir || join(workDir, "out"));
  await mkdir(outDir, { recursive: true });
  await mkdir(join(workDir, "work"), { recursive: true });
  try {
    const result = await runPlotChild({ kind: input.kind, sourceText: input.sourceText, outDir, title: input.title, workDir });
    return {
      file: result.file,
      log: `${result.log}[plot] isolation=child-process timeout=${PLOT_TIMEOUT_MS}ms (not a network sandbox, not Tianhe)\n`,
    };
  } catch (e) {
    const result = await runPlot({ kind: input.kind, sourceText: input.sourceText, outDir, title: input.title });
    const reason = e instanceof Error ? e.message : String(e);
    return {
      file: result.file,
      log: `${result.log}[plot] isolation=in-process fallback (${reason}); not a sandbox\n`,
    };
  }
}

function tsxCli(): string {
  const require = createRequire(join(process.cwd(), "package.json"));
  return require.resolve("tsx/cli");
}

function runPlotChild(input: {
  kind: PlotKind;
  sourceText: string;
  outDir: string;
  title?: string;
  workDir: string;
}): Promise<{ file: string; log: string }> {
  const worker = join(process.cwd(), "src/lib/plot/worker.ts");
  return new Promise((resolve, reject) => {
    let cli: string;
    try {
      cli = tsxCli();
    } catch (e) {
      reject(e);
      return;
    }
    const env: NodeJS.ProcessEnv = {
      HOME: join(input.workDir, "work"),
      TMPDIR: join(input.workDir, "work"),
      PATH: process.env.PATH || "/usr/bin",
      NODE_ENV: process.env.NODE_ENV,
    };
    const child = spawn(process.execPath, [cli, worker], {
      cwd: process.cwd(),
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout?.on("data", (c) => stdout.push(Buffer.from(c)));
    child.stderr?.on("data", (c) => stderr.push(Buffer.from(c)));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`plot child timeout ${PLOT_TIMEOUT_MS}ms`));
    }, PLOT_TIMEOUT_MS);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(Buffer.concat(stderr).toString("utf8") || `plot worker exit ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(stdout).toString("utf8")) as { file: string; log: string });
      } catch (e) {
        reject(e);
      }
    });
    child.stdin?.write(
      JSON.stringify({
        kind: input.kind,
        sourceText: input.sourceText,
        outDir: input.outDir,
        title: input.title,
      }),
    );
    child.stdin?.end();
  });
}
