import { copyFile, mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { manifestPath, tianheRefRoot, type GenomeChoice } from "@/lib/genomes/reference";
import { gpuJobEnvSnapshot, isGpuWeightSku } from "@/lib/pipelines/real/gpu-weight-ids";

const GENESETS = [
  "go_bp.gmt",
  "kegg_lite.gmt",
  "reactome_lite.gmt",
  "ligand_receptor.tsv",
  "restriction_enzymes.tsv",
  "celltype_markers.tsv",
];

/** Files the compute node reads. yhbatch does not reliably export the submit environment. */
export async function writeGenomeBundle(
  workDir: string,
  genome: GenomeChoice,
  pipelineId: string,
  extra?: { method?: string; mode?: string; task?: string; seed?: number; figure?: Record<string, unknown> },
): Promise<void> {
  const code = join(workDir, "code");
  const genesets = join(code, "genesets");
  await mkdir(genesets, { recursive: true });
  const refRoot = tianheRefRoot();
  await writeFile(
    join(code, "genome.json"),
    JSON.stringify(
      {
        species: genome.species,
        build: genome.build,
        genomeBuild: genome.build,
        label: genome.label,
        source: genome.source,
        refRoot,
        manifest: manifestPath(genome.species, genome.build, refRoot),
      },
      null,
      2,
    ),
  );
  const method = extra?.method?.trim() || "";
  const mode = extra?.mode?.trim() || "";
  const task = extra?.task?.trim() || "";
  await writeFile(
    join(code, "task.json"),
    JSON.stringify(
      {
        pipelineId,
        species: genome.species,
        genomeBuild: genome.build,
        ...(method ? { method } : {}),
        ...(mode ? { mode } : {}),
        ...(task ? { task } : {}),
        // The plan seed and figure parameters the confirmed plan showed the customer.
        // analysis.py reads them from here when yhbatch does not forward the environment.
        ...(typeof extra?.seed === "number" && Number.isFinite(extra.seed) ? { seed: extra.seed } : {}),
        ...(extra?.figure ?? {}),
      },
      null,
      2,
    ),
  );
  if (isGpuWeightSku(pipelineId)) {
    const snap = gpuJobEnvSnapshot();
    if (method && !snap.BIOGENIUS_PROTEIN_DESIGN_TOOL) snap.BIOGENIUS_PROTEIN_DESIGN_TOOL = method;
    if (task && !snap.BIOGENIUS_SC_FOUNDATION_TASK) snap.BIOGENIUS_SC_FOUNDATION_TASK = task;
    await writeFile(join(code, "gpu.json"), JSON.stringify(snap, null, 2));
  }
  for (const name of GENESETS) {
    const src = join(process.cwd(), "data", "genesets", name);
    try {
      await copyFile(src, join(genesets, name));
    } catch {
      /* A runner that needs the file fails on the node with a clear message. */
    }
  }
}
