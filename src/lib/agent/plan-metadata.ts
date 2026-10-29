import { gpuTierLabel } from "@/lib/pipelines/analysis-chain";
import { externalDepBadges, externalDepNote } from "@/lib/pipelines/external-deps";
import type { BioskillRecord } from "@/lib/pipelines/bioskills";
import type { PipelineDef } from "@/lib/pipelines/catalog";

type PipelinePlanMetadataSource = Pick<PipelineDef, "id" | "gpuTier" | "layerRole" | "externalDeps">;
type PlanBioskill = Pick<BioskillRecord, "id" | "name" | "pipelineId">;

/**
 * Metadata shared by chat-created drafts for an already selected pipeline.
 * Callers spread this after their own overrides to keep their precedence rules.
 */
export function pipelinePlanMetadata(
  pipe: PipelinePlanMetadataSource,
  matchedSkills: readonly PlanBioskill[],
) {
  return {
    gpuTier: pipe.gpuTier,
    gpuHint: pipe.gpuTier ? gpuTierLabel(pipe.gpuTier) : undefined,
    layerRole: pipe.layerRole,
    externalDeps: pipe.externalDeps,
    externalDepBadges: pipe.externalDeps ? externalDepBadges(pipe.externalDeps) : undefined,
    externalDepNote: externalDepNote(pipe.id),
    ...(matchedSkills.length
      ? {
          upstreamBioskills: matchedSkills.map(({ id, name, pipelineId }) => ({
            id,
            name,
            role: "index" as const,
            executable: false as const,
            pipelineId,
          })),
        }
      : {}),
  };
}
