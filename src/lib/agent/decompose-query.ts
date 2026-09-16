import { normalizeQuery } from "@/lib/agent/text";
import {
  CHAIN_TEMPLATES,
  assertNoOpenclawProductIds,
  type ChainTemplate,
  type ChainTemplateStep,
} from "@/lib/agent/chain-templates";
import { selectPipelineFromQuery, type RetrievedPipeline } from "@/lib/agent/retrieve";

export type DecomposeMode = "single-hub" | "chain";

export type DecomposedQuery = {
  mode: DecomposeMode;
  templateId?: string;
  templateName?: string;
  steps?: ChainTemplateStep[];
  primarySku?: string;
  /** Populated in single-hub mode from retrieve. */
  retrieved?: RetrievedPipeline | null;
  /** Matched domain tags for debugging / UI hints. */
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

/** Simple plot / single-assay queries stay on one hub SKU. */
function isSimpleSingleHub(q: string, flags: DomainFlags): boolean {
  if (flags.plot && !flags.spatial && !flags.scrna && !flags.tme) return true;
  const retrieved = selectPipelineFromQuery(q);
  if (!retrieved) return false;
  if (retrieved.pipelineId === "plot-agent-v1" && flags.plot) return true;
  if (retrieved.score >= 12 && !isMultiDomain(flags)) return true;
  return false;
}

/**
 * Decompose a natural-language research query into a template-bound multi-skill chain
 * or a single catalog hub SKU.
 */
export function decomposeQuery(query: string): DecomposedQuery {
  const q = query.trim();
  const flags = detectDomains(q);
  const domains = domainTags(flags);

  if (isSimpleSingleHub(q, flags)) {
    return { mode: "single-hub", retrieved: selectPipelineFromQuery(q), domains };
  }

  const template = matchTemplate(q, flags);
  if (template && (isMultiDomain(flags) || template.id === "lung-cancer-tme-demo")) {
    assertNoOpenclawProductIds(template.steps);
    return {
      mode: "chain",
      templateId: template.id,
      templateName: template.name,
      steps: template.steps,
      primarySku: template.primarySku,
      domains,
    };
  }

  if (template && template.id !== "scrna-only" && template.id !== "spatial-only") {
    assertNoOpenclawProductIds(template.steps);
    return {
      mode: "chain",
      templateId: template.id,
      templateName: template.name,
      steps: template.steps,
      primarySku: template.primarySku,
      domains,
    };
  }

  const retrieved = selectPipelineFromQuery(q);
  if (retrieved && retrieved.score >= 8 && !isMultiDomain(flags)) {
    return { mode: "single-hub", retrieved, domains };
  }

  if (template && isMultiDomain(flags)) {
    assertNoOpenclawProductIds(template.steps);
    return {
      mode: "chain",
      templateId: template.id,
      templateName: template.name,
      steps: template.steps,
      primarySku: template.primarySku,
      domains,
    };
  }

  return { mode: "single-hub", retrieved, domains };
}
