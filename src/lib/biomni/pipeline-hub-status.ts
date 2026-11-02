import { PIPELINES, USER_RUNNABLE_PIPELINE_IDS, pipelineCapabilityStatus } from "@/lib/pipelines/catalog";
import { PIPELINE_REFERENCES } from "@/lib/biomni/pipeline-hub";

/** Derive visible state from the same catalog and runnable list used by the product. */
export function buildRelatedStatus() {
  const known = new Set(PIPELINES.map((pipeline) => pipeline.id));
  const runnable = new Set<string>(USER_RUNNABLE_PIPELINE_IDS);
  return Object.fromEntries(
    PIPELINE_REFERENCES.flatMap((reference) => reference.related)
      .filter((id) => known.has(id))
      .map((id) => [id, { status: pipelineCapabilityStatus(id), runnable: runnable.has(id) }]),
  );
}
