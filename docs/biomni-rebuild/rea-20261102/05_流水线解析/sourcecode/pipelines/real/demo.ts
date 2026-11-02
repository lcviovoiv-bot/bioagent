import { copyFile, mkdir } from "fs/promises";
import { dirname, join } from "path";
import { getRealRunner } from "@/lib/pipelines/real/registry";

/** Copy a runner's bundled demo inputs into workDir/in. Returns false when the SKU has no real demo. */
export async function stageServerRunnerDemo(pipelineId: string, destIn: string): Promise<boolean> {
  const runner = getRealRunner(pipelineId);
  if (!runner?.demoFiles.length) return false;
  await mkdir(destIn, { recursive: true });
  for (const file of runner.demoFiles) {
    const dest = join(destIn, file.dest);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(join(process.cwd(), file.src), dest);
  }
  return true;
}
