import { normalizeQuery } from "@/lib/agent/text";
import {
  CHAIN_TEMPLATES,
  assertNoOpenclawProductIds,
  computeChainGroups,
  resolveTemplateSteps,
  type ChainGroup,
  type ChainTemplate,
  type ChainTemplateStep,
} from "@/lib/agent/chain-templates";
import {
  isClearlyAtomicIntent,
  isSpatialHypothesisQuery,
  isStSpecificQuery,
} from "@/lib/agent/routing-hints";
import { selectPipelineFromQuery, type RetrievedPipeline } from "@/lib/agent/retrieve";
import {
  canBePrimarySku,
  isAtomicSku,
  layerRoleOfSku,
} from "@/lib/pipelines/analysis-chain";

export type DecomposeMode = "single-hub" | "chain";

export type DecomposedQuery = {
  mode: DecomposeMode;
  templateId?: string;
  templateName?: string;
  steps?: ChainTemplateStep[];
  primarySku?: string;
  /** Umbrella hub (spatial-agent-v1 / tme-immune-v1) when children are active. */
  parentSku?: string;
  delegateSku?: string;
  chainGroups?: ChainGroup[];
  retrieved?: RetrievedPipeline | null;
  domains?: string[];
};

type DomainFlags = {
  spatial: boolean;
  scrna: boolean;
  tme: boolean;
  biomarker: boolean;
  lung: boolean;
  plot: boolean;
};

function detectDomains(q: string): DomainFlags {
  const n = normalizeQuery(q);
  return {
    spatial: /空间|spatial|visium|stereo|空间转录|空间单细胞/.test(n),
    scrna: /单细胞|scrna|sc-rna|single.cell|sc[\s-]?rna/.test(n),
    tme: /微环境|tme\b|免疫|immune|肿瘤微环境|免疫抑制/.test(n),
    biomarker: /标志物|biomarker|靶点|marker/.test(n),
    lung: /肺癌|lung\s*cancer|nsclc|肺腺|肺鳞/.test(n),
    plot: /画.*图|火山|volcano|pca|柱状|plot\s*agent|出图/.test(n),
  };
}

function domainTags(flags: DomainFlags): string[] {
  const tags: string[] = [];
  if (flags.spatial) tags.push("spatial");
  if (flags.scrna) tags.push("scrna");
  if (flags.tme) tags.push("tme");
  if (flags.biomarker) tags.push("biomarker");
  if (flags.lung) tags.push("lung");
  return tags;
}

function isMultiDomain(flags: DomainFlags): boolean {
  const domains = [flags.spatial, flags.scrna, flags.tme, flags.biomarker, flags.lung].filter(Boolean);
  return domains.length >= 2;
}

function matchTemplate(q: string, flags: DomainFlags): ChainTemplate | undefined {
  // ST Visium/Xenium end-to-end wins over spatial+tme keyword overlap (e.g. 免疫浸润).
  if (isStSpecificQuery(q) && !flags.lung && !flags.biomarker) {
    return CHAIN_TEMPLATES.find((t) => t.id === "spatial-only");
  }
  for (const template of CHAIN_TEMPLATES) {
    if (template.patterns.some((re) => re.test(q))) return template;
  }
  if (flags.lung && flags.spatial && (flags.tme || flags.biomarker)) {
    return CHAIN_TEMPLATES.find((t) => t.id === "lung-cancer-tme-demo");
  }
  if (flags.spatial && (flags.tme || flags.biomarker) && flags.scrna) {
    return CHAIN_TEMPLATES.find((t) => t.id === "lung-cancer-tme-demo");
  }
  if (flags.spatial && (flags.tme || flags.biomarker)) {
    return CHAIN_TEMPLATES.find((t) => t.id === "spatial-tme");
  }
  if (flags.spatial && flags.scrna) {
    return CHAIN_TEMPLATES.find((t) => t.id === "spatial-tme");
  }
  if (flags.spatial && isMultiDomain(flags)) {
    return CHAIN_TEMPLATES.find((t) => t.id === "spatial-only");
  }
  if (flags.scrna && isMultiDomain(flags)) {
    return CHAIN_TEMPLATES.find((t) => t.id === "scrna-only");
  }
  return undefined;
}

function resolveHubHierarchy(template: ChainTemplate, q: string): {
  primarySku: string;
  parentSku?: string;
  delegateSku?: string;
} {
  const st = isStSpecificQuery(q) && !isSpatialHypothesisQuery(q);
  const parentSku = template.parentSku || (st ? "spatial-agent-v1" : undefined);
  const delegateSku = st ? "st-agent-v1" : template.delegateSku;

  if (template.id === "spatial-only" && st) {
    return { primarySku: "spatial-agent-v1", parentSku: "spatial-agent-v1", delegateSku: "st-agent-v1" };
  }
  if (st && template.primarySku === "spatial-agent-v1") {
    return { primarySku: "spatial-agent-v1", parentSku: "spatial-agent-v1", delegateSku: "st-agent-v1" };
  }
  // TME templates: tme-immune-v1 is TOP umbrella; spatial/sc are children.
  if (template.primarySku === "tme-immune-v1") {
    return {
      primarySku: "tme-immune-v1",
      parentSku: "tme-immune-v1",
      delegateSku: st ? "st-agent-v1" : template.delegateSku,
    };
  }
  return {
    primarySku: template.primarySku,
    parentSku: parentSku || template.parentSku,
    delegateSku,
  };
}

function packChain(template: ChainTemplate, q: string, domains: string[]): DecomposedQuery {
  const steps = resolveTemplateSteps(template, q);
  assertNoOpenclawProductIds(steps);
  const hubs = resolveHubHierarchy(template, q);
  if (!canBePrimarySku(hubs.primarySku) && isAtomicSku(hubs.primarySku)) {
    throw new Error(`chain primary must not be atomic SKU: ${hubs.primarySku}`);
  }
  return {
    mode: "chain",
    templateId: template.id,
    templateName: template.name,
    steps,
    primarySku: hubs.primarySku,
    parentSku: hubs.parentSku,
    delegateSku: hubs.delegateSku,
    chainGroups: computeChainGroups(steps),
    domains,
  };
}

function isSimpleSingleHub(q: string, flags: DomainFlags): boolean {
  if (flags.plot && !flags.spatial && !flags.scrna && !flags.tme) return true;
  if (isClearlyAtomicIntent(q) && !isMultiDomain(flags)) return true;
  const retrieved = selectPipelineFromQuery(q);
  if (!retrieved) return false;
  if (retrieved.pipelineId === "plot-agent-v1" && flags.plot) return true;
  if (retrieved.score >= 12 && !isMultiDomain(flags)) {
    // Atomic may be sole hub only for clearly atomic / non-complex intents.
    if (isAtomicSku(retrieved.pipelineId) && !isClearlyAtomicIntent(q)) return false;
    return true;
  }
  return false;
}

export function decomposeQuery(query: string): DecomposedQuery {
  const q = query.trim();
  const flags = detectDomains(q);
  const domains = domainTags(flags);

  if (isSimpleSingleHub(q, flags)) {
    const retrieved = selectPipelineFromQuery(q);
    // Never promote atomic to orchestrator primary for complex multi-domain.
    if (retrieved && isAtomicSku(retrieved.pipelineId) && isMultiDomain(flags)) {
      const template = matchTemplate(q, flags);
      if (template) return packChain(template, q, domains);
    }
    return { mode: "single-hub", retrieved, domains };
  }

  const template = matchTemplate(q, flags);
  if (template && (isMultiDomain(flags) || template.id === "lung-cancer-tme-demo")) {
    return packChain(template, q, domains);
  }

  if (template && template.id !== "scrna-only" && template.id !== "spatial-only") {
    return packChain(template, q, domains);
  }

  const retrieved = selectPipelineFromQuery(q);
  if (retrieved && retrieved.score >= 8 && !isMultiDomain(flags)) {
    if (isAtomicSku(retrieved.pipelineId) && !isClearlyAtomicIntent(q) && !canBePrimarySku(retrieved.pipelineId)) {
      if (template) return packChain(template, q, domains);
    }
    return { mode: "single-hub", retrieved, domains };
  }

  if (template && isMultiDomain(flags)) {
    return packChain(template, q, domains);
  }

  return { mode: "single-hub", retrieved, domains };
}

/** Expose for tests: primary SKU layerRole must not be atomic for chain mode. */
export function assertChainPrimaryRole(primarySku: string): void {
  const role = layerRoleOfSku(primarySku);
  if (role === "atomic") {
    throw new Error(`atomic SKU ${primarySku} cannot be chain primary / orchestrator`);
  }
}
