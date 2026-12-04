import projection from "../../../../data/biomni-runtime/official-source.json";

export type OfficialToolDescription = {
  name: string; module: string; source: string; description: string;
  required_parameters: Array<{ name: string; type: string; description: string }>;
  optional_parameters?: Array<{ name: string; type: string; description: string }>;
};

export const OFFICIAL_BIOMNI_TOOLS: readonly OfficialToolDescription[] = projection.tools;

export function officialOligoAnnealingProtocol() {
  return structuredClone(projection.oligoAnnealingProtocol.value);
}

/** Rendering only; volumes, temperatures and timings come from original Python. */
export function renderOfficialOligoAnnealingProtocol() {
  const value = officialOligoAnnealingProtocol();
  return `寡核苷酸退火：官方 Biomni 源码协议（无磷酸化）\n${JSON.stringify(value, null, 2)}`;
}

export function searchOfficialBiomniTools(query: string, limit: number, offset = 0) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const found = OFFICIAL_BIOMNI_TOOLS.filter(t => words.every(w => `${t.name} ${t.module} ${t.description}`.toLowerCase().includes(w)));
  return {
    source: "locked-upstream-biomni-tool-descriptions",
    license: projection.license,
    total: found.length,
    offset,
    returned: Math.max(0, Math.min(limit, found.length - offset)),
    tools: found.slice(offset, offset + limit),
    executionStatus: "catalog_only_not_runtime_readiness",
  };
}

/** One tool description by exact upstream name, for schema-on-demand lookups. */
export function officialBiomniTool(name: string) {
  return OFFICIAL_BIOMNI_TOOLS.find(t => t.name === name);
}
