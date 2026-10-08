import { readFile } from "fs/promises";
import { join } from "path";

export type GeneSet = { id: string; description: string; source: string; genes: string[] };

export async function loadGmt(relPath: string, source: string): Promise<GeneSet[]> {
  const text = await readFile(join(process.cwd(), relPath), "utf8");
  const sets: GeneSet[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.split("\t");
    if (parts.length < 3) continue;
    const genes = [...new Set(parts.slice(2).map((g) => g.trim().toUpperCase()).filter(Boolean))];
    if (genes.length < 5) continue;
    sets.push({ id: parts[0], description: parts[1], source, genes });
  }
  return sets;
}

export async function loadCuratedGeneSets(): Promise<GeneSet[]> {
  const [go, kegg, reactome] = await Promise.all([
    loadGmt("data/genesets/go_bp.gmt", "GO_BP_CURATED"),
    loadGmt("data/genesets/kegg_lite.gmt", "KEGG_CURATED"),
    loadGmt("data/genesets/reactome_lite.gmt", "REACTOME_CURATED"),
  ]);
  return [...go, ...kegg, ...reactome];
}
