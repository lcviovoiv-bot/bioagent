import { mkdir } from "fs/promises";
import { join } from "path";
import { runPlot, type PlotKind } from "@/lib/plot/run";
import {
  PLOT_SANDBOX,
  assertInsideSandbox,
  withBlockedNetwork,
  withTimeout,
} from "@/lib/sandbox/boundary";

export async function runPlotInSandbox(input: {
  workDir: string;
  kind: PlotKind;
  sourceText: string;
  outDir?: string;
  title?: string;
}) {
  const workDir = assertInsideSandbox(input.workDir, input.workDir);
  const outDir = assertInsideSandbox(workDir, input.outDir || join(workDir, "out"));
  await mkdir(outDir, { recursive: true });
  return withBlockedNetwork(() =>
    withTimeout(PLOT_SANDBOX.timeoutMs, () =>
      runPlot({ kind: input.kind, sourceText: input.sourceText, outDir, title: input.title }),
    ),
  );
}

export function sandboxLogLine(kind: string) {
  return `[plot] kind=${kind} sandbox=no-network timeout=${PLOT_SANDBOX.timeoutMs}ms fs=job-work-dir-only als-fetch-guard=1\n`;
}
