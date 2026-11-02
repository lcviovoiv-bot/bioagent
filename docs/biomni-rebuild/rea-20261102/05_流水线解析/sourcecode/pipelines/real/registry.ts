import { chromatinStateRunner, literatureSearchRunner, stAgentRunner } from "@/lib/pipelines/real/runners/batch-f";
import {
  pharmacologyAdmetRunner,
  scCellAgentRunner,
  structureQueryRunner,
  tooluniverseBusRunner,
} from "@/lib/pipelines/real/runners/batch-i";
import {
  bioengineeringRunner,
  fbaRunner,
  liquidHandlerRunner,
  pathologyImageRunner,
  synbioCircuitRunner,
} from "@/lib/pipelines/real/runners/batch-j";
import { bioimagingSegRunner } from "@/lib/pipelines/real/runners/batch-k";
import { proteinDesignRunner, scFoundationRunner } from "@/lib/pipelines/real/runners/gpu-infer";
import { databaseQueryRunner } from "@/lib/pipelines/real/runners/database-query";
import { bulkBridgeRunner, spatialDeconvRunner } from "@/lib/pipelines/real/runners/deconvolution";
import { hicRunner, infercnvRunner, scatacRunner } from "@/lib/pipelines/real/runners/genomics-g";
import { cancerCnvRunner, enhancerGeneRunner } from "@/lib/pipelines/real/runners/intervals";
import { atacRunner, chipseqRunner, methylationRunner, mirnaRunner } from "@/lib/pipelines/real/runners/ngs";
import { wesRunner, wgsRunner } from "@/lib/pipelines/real/runners/variants";
import { ngsAnalysisRunner } from "@/lib/pipelines/real/runners/ngs-orchestrator";
import { spatialAgentRunner } from "@/lib/pipelines/real/runners/spatial-agent";
import { cellCommRunner, glycoRunner, kineticsRunner, molbioRunner } from "@/lib/pipelines/real/runners/sequence";
import { enrichmentRunner } from "@/lib/pipelines/real/runners/enrichment";
import { crisprEditRunner, motifRunner, physiologyRunner } from "@/lib/pipelines/real/runners/light-extra";
import { gwasRunner, heritabilityRunner, longreadRunner, protocolsRunner } from "@/lib/pipelines/real/runners/batch-h";
import {
  bacterialRunner,
  cellFreeRunner,
  metagenomeRunner,
  perturbRunner,
  repertoireRunner,
  tumorMutRunner,
} from "@/lib/pipelines/real/runners/longtail";
import { flowRunner, grnRunner, immunologyRunner, proteomicsRunner, scrnaRunner, trajectoryRunner } from "@/lib/pipelines/real/runners/matrix";
import { plotProRunner } from "@/lib/pipelines/real/runners/plot-pro";
import { scAnnotationRunner, scBatchRunner } from "@/lib/pipelines/real/runners/single-cell";
import {
  spatialCommRunner,
  spatialDomainsRunner,
  spatialNeighborsRunner,
  spatialStatsRunner,
  spatialTxRunner,
} from "@/lib/pipelines/real/runners/spatial";
import { tmeImmuneRunner } from "@/lib/pipelines/real/runners/tme";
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
  physiologyRunner,
  motifRunner,
  crisprEditRunner,
  repertoireRunner,
  metagenomeRunner,
  tumorMutRunner,
  bacterialRunner,
  cellFreeRunner,
  literatureSearchRunner,
  stAgentRunner,
  perturbRunner,
  longreadRunner,
  gwasRunner,
  heritabilityRunner,
  protocolsRunner,
  bulkBridgeRunner,
  chipseqRunner,
  atacRunner,
  mirnaRunner,
  methylationRunner,
  scAnnotationRunner,
  scBatchRunner,
  spatialTxRunner,
  spatialNeighborsRunner,
  spatialStatsRunner,
  spatialDomainsRunner,
  spatialCommRunner,
  spatialDeconvRunner,
  ngsAnalysisRunner,
  tmeImmuneRunner,
  databaseQueryRunner,
  cancerCnvRunner,
  enhancerGeneRunner,
  chromatinStateRunner,
  infercnvRunner,
  hicRunner,
  scatacRunner,
  spatialAgentRunner,
  scCellAgentRunner,
  tooluniverseBusRunner,
  structureQueryRunner,
  pharmacologyAdmetRunner,
  fbaRunner,
  synbioCircuitRunner,
  bioengineeringRunner,
  liquidHandlerRunner,
  pathologyImageRunner,
  bioimagingSegRunner,
  proteinDesignRunner,
  scFoundationRunner,
  wgsRunner,
  wesRunner,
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
