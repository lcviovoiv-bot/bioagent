import { cellCommRunner, glycoRunner, kineticsRunner, molbioRunner } from "@/lib/pipelines/real/runners/sequence";
import { enrichmentRunner } from "@/lib/pipelines/real/runners/enrichment";
import { flowRunner, grnRunner, immunologyRunner, proteomicsRunner, scrnaRunner, trajectoryRunner } from "@/lib/pipelines/real/runners/matrix";
import { plotProRunner } from "@/lib/pipelines/real/runners/plot-pro";
import type { RealRunner } from "@/lib/pipelines/real/types";

const RUNNERS: RealRunner[] = [
  enrichmentRunner,
  plotProRunner,
  proteomicsRunner,
  grnRunner,
  kineticsRunner,
  glycoRunner,
  molbioRunner,
  scrnaRunner,
  trajectoryRunner,
  cellCommRunner,
  flowRunner,
  immunologyRunner,
];

const BY_ID = new Map(RUNNERS.map((runner) => [runner.pipelineId, runner]));

export function listRealRunners(): RealRunner[] {
  return RUNNERS;
}

export function getRealRunner(pipelineId: string): RealRunner | undefined {
  return BY_ID.get(pipelineId);
}

export function hasRealRunner(pipelineId: string): boolean {
  return BY_ID.has(pipelineId);
}
