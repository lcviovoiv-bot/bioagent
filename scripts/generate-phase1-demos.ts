/**
 * Regenerates bundled Phase 1 demo inputs and the offline gene-set GMT.
 * Run: npx tsx scripts/generate-phase1-demos.ts
 */
import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { renderGmt } from "../src/lib/analysis/gene-sets";
import { mulberry32 } from "../src/lib/analysis/stats";

const root = process.cwd();

function normal(rng: () => number): number {
  const u = Math.max(1e-9, rng());
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function tsv(rows: string[][]): string {
  return rows.map((row) => row.join("\t")).join("\n") + "\n";
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

async function writeSku(id: string, files: Record<string, string>) {
  const dir = join(root, "data/demo/skus", id);
  await mkdir(dir, { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    await writeFile(join(dir, name), body);
  }
}

function fasta(records: { id: string; seq: string }[]): string {
  return records
    .map((rec) => `>${rec.id}\n${rec.seq.match(/.{1,60}/g)?.join("\n")}`)
    .join("\n") + "\n";
}

async function main() {
  await mkdir(join(root, "data/reference/gene-sets"), { recursive: true });
  await mkdir(join(root, "data/reference/ligand-receptor"), { recursive: true });
  await writeFile(join(root, "data/reference/gene-sets/human_curated.gmt"), renderGmt());
  const pairs = [
    ["ligand", "receptor"],
    ["IFNG", "IFNGR1"],
    ["IFNG", "IFNGR2"],
    ["CXCL12", "CXCR4"],
    ["CD40LG", "CD40"],
    ["IL2", "IL2RA"],
    ["TNF", "TNFRSF1A"],
    ["CCL2", "CCR2"],
    ["CCL5", "CCR5"],
    ["VEGFA", "KDR"],
    ["TGFB1", "TGFBR2"],
    ["FASLG", "FAS"],
    ["CXCL10", "CXCR3"],
    ["CXCL9", "CXCR3"],
    ["IL6", "IL6R"],
    ["CD28", "CD80"],
  ];
  await writeFile(join(root, "data/reference/ligand-receptor/pairs.tsv"), tsv(pairs));

  const { CURATED_GENE_SETS } = await import("../src/lib/analysis/gene-sets");
  const apoptosis = CURATED_GENE_SETS.find((set) => set.id === "GOBP_APOPTOTIC_PROCESS")!.genes;
  const interferon = CURATED_GENE_SETS.find((set) => set.id === "GOBP_INTERFERON_GAMMA")!.genes;
  const sig = new Set([...apoptosis, ...interferon]);
  const background = [...new Set(CURATED_GENE_SETS.flatMap((set) => set.genes))].filter((gene) => !sig.has(gene)).slice(0, 140);
  const degRows = [["gene", "baseMean", "log2FC", "pvalue", "padj"]];
  for (const gene of [...sig, ...background]) {
    if (sig.has(gene)) degRows.push([gene, "80.000", gene.startsWith("BCL2") || gene === "XIAP" ? "-1.8000" : "2.1000", "1.000e-6", "2.000e-5"]);
    else degRows.push([gene, "20.000", "0.0500", "7.500e-1", "9.200e-1"]);
  }
  await writeSku("enrichment-v1", { "deg.tsv": tsv(degRows) });

  const rng = mulberry32(42);
  const exprGenes = ["BAX", "CASP3", "STAT1", "MX1", "CDK1", "MKI67", "CD3D", "MS4A1", "ACTB", "GAPDH", "RPLP0", "HSP90AB1"];
  const samples = ["C1", "C2", "C3", "C4", "T1", "T2", "T3", "T4"];
  const expr = [["gene", ...samples]];
  for (const gene of exprGenes) {
    expr.push([gene, ...samples.map((sample) => {
      const treat = sample.startsWith("T");
      const base = gene === "BAX" || gene === "CASP3" || gene === "STAT1" || gene === "MX1" ? (treat ? 80 : 10) : 25;
      return String(Math.max(0, Math.round(base + normal(rng) * 3)));
    })]);
  }
  const survival = [["patient", "time", "status", "group"]];
  for (let i = 0; i < 40; i++) {
    const timeA = Math.max(1, Math.round(-40 * Math.log(Math.max(1e-4, rng()))));
    const censorA = rng() < 0.12;
    survival.push([`A${String(i + 1).padStart(2, "0")}`, String(censorA ? Math.max(1, Math.round(timeA * 0.5)) : timeA), censorA ? "0" : "1", "control"]);
    const timeB = Math.max(1, Math.round(-14 * Math.log(Math.max(1e-4, rng()))));
    const censorB = rng() < 0.12;
    survival.push([`B${String(i + 1).padStart(2, "0")}`, String(censorB ? Math.max(1, Math.round(timeB * 0.5)) : timeB), censorB ? "0" : "1", "treated"]);
  }
  const values = [["sample", "group", "value"]];
  for (const group of ["ctrl", "low", "high"]) {
    const center = group === "high" ? 40 : group === "low" ? 18 : 16;
    for (let i = 0; i < 16; i++) values.push([`${group}${i + 1}`, group, (center + normal(rng) * 2).toFixed(3)]);
  }
  await writeSku("plot-pro-v1", {
    "deg.tsv": tsv(degRows.slice(0, 81)),
    "expression.tsv": tsv(expr),
    "survival.tsv": tsv(survival),
    "values.tsv": tsv(values),
  });

  const tGenes = ["CD3D", "CD3E", "CD8A", "IL7R", "LCK", "GZMB", "NKG7", "CCL5"];
  const bGenes = ["MS4A1", "CD79A", "CD79B", "CD19", "PAX5", "BANK1", "CD22", "BLK"];
  const mGenes = ["LYZ", "CD14", "S100A8", "S100A9", "FCGR3A", "CST3", "VCAN", "TYROBP"];
  const noise = ["ACTB", "GAPDH", "B2M", "RPLP0", "HSPA8", "EEF1A1", "RPS6", "RPL8", "TUBB", "UBC", "FTH1", "FTL"];
  const scrnaGenes = [...tGenes, ...bGenes, ...mGenes, ...noise];
  const cellSpecs: { id: string; type: "T" | "B" | "M" }[] = [];
  for (let i = 0; i < 120; i++) {
    cellSpecs.push({ id: `T${String(i + 1).padStart(3, "0")}`, type: "T" });
    cellSpecs.push({ id: `B${String(i + 1).padStart(3, "0")}`, type: "B" });
    cellSpecs.push({ id: `M${String(i + 1).padStart(3, "0")}`, type: "M" });
  }
  const cellOrder = shuffle(cellSpecs, rng);
  const scrna = [["gene", ...cellOrder.map((cell) => cell.id)]];
  for (const gene of scrnaGenes) {
    const row = [gene];
    for (const cell of cellOrder) {
      const on =
        (cell.type === "T" && tGenes.includes(gene)) ||
        (cell.type === "B" && bGenes.includes(gene)) ||
        (cell.type === "M" && mGenes.includes(gene));
      const mu = on ? 70 : noise.includes(gene) ? 12 : 1.2;
      row.push(String(Math.max(0, Math.round(mu + normal(rng) * Math.sqrt(mu)))));
    }
    scrna.push(row);
  }
  await writeSku("scrna-seq-v1", { "counts.tsv": tsv(scrna) });

  const protSamples = ["c1", "c2", "c3", "c4", "t1", "t2", "t3", "t4"];
  const proteins = Array.from({ length: 48 }, (_, i) => `P${String(i + 1).padStart(3, "0")}`);
  const intensities = [["protein", ...protSamples]];
  for (let i = 0; i < proteins.length; i++) {
    intensities.push([proteins[i], ...protSamples.map((sample) => {
      const treat = sample.startsWith("t");
      const changed = i < 14;
      const base = changed ? (treat ? 400 : 40) : 100;
      return String(Math.max(1, Math.round(base * (1 + normal(rng) * 0.08))));
    })]);
  }
  const meta = [["sample", "group"], ...protSamples.map((sample) => [sample, sample.startsWith("t") ? "treat" : "ctrl"])];
  await writeSku("proteomics-v1", { "intensities.tsv": tsv(intensities), "metadata.tsv": tsv(meta) });

  const wSamples = Array.from({ length: 16 }, (_, i) => `s${i + 1}`);
  const latentA = wSamples.map(() => normal(rng));
  const latentB = wSamples.map(() => normal(rng));
  const wGenes = [
    ...Array.from({ length: 10 }, (_, i) => `MODA${i + 1}`),
    ...Array.from({ length: 10 }, (_, i) => `MODB${i + 1}`),
    ...Array.from({ length: 4 }, (_, i) => `NOISE${i + 1}`),
  ];
  const wExpr = [["gene", ...wSamples]];
  wGenes.forEach((gene, i) => {
    wExpr.push([gene, ...wSamples.map((_, s) => {
      const signal = i < 10 ? latentA[s] : i < 20 ? latentB[s] : 0;
      return (10 + signal * 4 + normal(rng) * 0.3).toFixed(4);
    })]);
  });
  await writeSku("multiomics-grn-v1", { "expression.tsv": tsv(wExpr) });

  const substrates = [1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128];
  const kinetics = [["substrate", "velocity"]];
  for (const s of substrates) {
    for (let rep = 0; rep < 3; rep++) {
      const truth = (80 * s) / (25 + s);
      kinetics.push([String(s), (truth * (1 + normal(rng) * 0.03)).toFixed(4)]);
    }
  }
  await writeSku("enzyme-kinetics-v1", { "kinetics.tsv": tsv(kinetics) });

  const ctypes = ["T_cell", "Macrophage", "Fibroblast", "B_cell", "Tumor"];
  const lrGenes = ["IFNG", "IFNGR1", "CXCL12", "CXCR4", "CD40LG", "CD40", "IL2", "IL2RA", "TNF", "TNFRSF1A", "CCL2", "CCR2", "VEGFA", "KDR", "TGFB1", "TGFBR2", "ACTB", "GAPDH", "RPLP0", "B2M"];
  const high: Record<string, string[]> = {
    IFNG: ["T_cell"],
    IFNGR1: ["Macrophage"],
    CXCL12: ["Fibroblast"],
    CXCR4: ["T_cell", "Tumor"],
    CD40LG: ["T_cell"],
    CD40: ["B_cell", "Macrophage"],
    IL2: ["T_cell"],
    IL2RA: ["T_cell"],
    TNF: ["Macrophage"],
    TNFRSF1A: ["Tumor"],
    CCL2: ["Macrophage", "Fibroblast"],
    CCR2: ["Macrophage"],
    VEGFA: ["Tumor"],
    KDR: ["Fibroblast"],
    TGFB1: ["Fibroblast"],
    TGFBR2: ["Tumor", "T_cell"],
  };
  const comm = [["gene", ...ctypes]];
  for (const gene of lrGenes) {
    comm.push([gene, ...ctypes.map((ct) => String((high[gene] ?? []).includes(ct) ? 50 : 1))]);
  }
  await writeSku("cell-comm-v1", { "expression.tsv": tsv(comm) });

  const markers = ["CD3", "CD19", "CD14", "CD4", "CD8", "CD45"];
  const events = [["event", ...markers]];
  for (let i = 0; i < 80; i++) {
    const cd4 = i < 40;
    events.push([`T${i + 1}`, ...[80, 2, 1, cd4 ? 70 : 5, cd4 ? 4 : 75, 90].map((v) => (v + normal(rng) * 3).toFixed(2))]);
  }
  for (let i = 0; i < 80; i++) events.push([`B${i + 1}`, ...[2, 85, 1, 3, 2, 88].map((v) => (v + normal(rng) * 3).toFixed(2))]);
  for (let i = 0; i < 80; i++) events.push([`Mo${i + 1}`, ...[3, 2, 90, 4, 3, 92].map((v) => (v + normal(rng) * 3).toFixed(2))]);
  await writeSku("flow-cyto-v1", { "events.tsv": tsv(events) });

  const a = 0.08;
  const d = 2.4;
  const c = 28;
  const b = 1.15;
  const standards = [["concentration", "od"]];
  for (const conc of [0.3, 1, 3, 10, 30, 100, 300, 1000]) {
    for (let rep = 0; rep < 2; rep++) {
      const y = d + (a - d) / (1 + (conc / c) ** b);
      standards.push([String(conc), (y + normal(rng) * 0.01).toFixed(4)]);
    }
  }
  const unknowns = [["sample", "od"]];
  for (const [name, conc] of [["U1", 5], ["U2", 8], ["U3", 20], ["U4", 25], ["U5", 60], ["U6", 90], ["U7", 150], ["U8", 220], ["U9", 12], ["U10", 40], ["U11", 70], ["U12", 110]] as const) {
    const y = d + (a - d) / (1 + (conc / c) ** b);
    unknowns.push([name, (y + normal(rng) * 0.008).toFixed(4)]);
  }
  await writeSku("immunology-assay-v1", { "standards.tsv": tsv(standards), "unknowns.tsv": tsv(unknowns) });

  const rhythm = [["hour", "value"]];
  for (let h = 0; h < 48; h++) rhythm.push([String(h), (20 + 8 * Math.cos((2 * Math.PI * (h - 6)) / 24) + normal(rng) * 0.4).toFixed(3)]);
  const physGroups = [["group", "value"]];
  for (let i = 0; i < 18; i++) {
    physGroups.push(["rest", (10 + normal(rng)).toFixed(3)]);
    physGroups.push(["mild", (12 + normal(rng)).toFixed(3)]);
    physGroups.push(["peak", (30 + normal(rng)).toFixed(3)]);
  }
  await writeSku("physiology-v1", { "rhythm.tsv": tsv(rhythm), "groups.tsv": tsv(physGroups) });

  function protein(id: string, sites: number[]): string {
    const aa = "ACDEFGHIKLMQRSTVWY";
    const chars = Array.from({ length: 360 }, () => aa[Math.floor(rng() * aa.length)]);
    for (const pos of sites) {
      chars[pos] = "N";
      chars[pos + 1] = "A";
      chars[pos + 2] = pos % 2 === 0 ? "S" : "T";
    }
    chars[20] = "N";
    chars[21] = "P";
    chars[22] = "S";
    return chars.join("");
  }
  await writeSku("glycoengineering-v1", {
    "proteins.fasta": fasta([
      { id: "DEMO_EPO_LIKE", seq: protein("a", [40, 90, 150, 210, 300]) },
      { id: "DEMO_IGG_LIKE", seq: protein("b", [55, 130, 240]) },
      { id: "DEMO_SPIKE_LIKE", seq: protein("c", [70, 110, 180, 260, 330]) },
    ]),
  });

  const trajGenes = Array.from({ length: 20 }, (_, i) => `G${i + 1}`);
  const trajCells = shuffle(Array.from({ length: 80 }, (_, i) => i), rng);
  const traj = [["gene", ...trajCells.map((i) => `cell${String(i).padStart(2, "0")}`)]];
  for (let g = 0; g < trajGenes.length; g++) {
    traj.push([trajGenes[g], ...trajCells.map((i) => {
      const t = i / 79;
      const signal = g < 8 ? 2 + 30 * t : g < 14 ? 30 - 28 * t : 6;
      return String(Math.max(0, Math.round(signal + normal(rng) * 0.8)));
    })]);
  }
  await writeSku("trajectory-v1", { "counts.tsv": tsv(traj) });

  const types = ["T_cell", "Monocyte", "B_cell", "Fibroblast"];
  const sigGenes = Array.from({ length: 24 }, (_, i) => `SG${i + 1}`);
  const signature = [["gene", ...types]];
  for (let g = 0; g < sigGenes.length; g++) {
    const owner = g % 4;
    signature.push([sigGenes[g], ...types.map((_, t) => (t === owner ? "40" : "1"))]);
  }
  const fractions = [
    [0.5, 0.2, 0.2, 0.1],
    [0.1, 0.6, 0.2, 0.1],
    [0.2, 0.1, 0.6, 0.1],
    [0.1, 0.1, 0.2, 0.6],
    [0.3, 0.3, 0.2, 0.2],
    [0.15, 0.25, 0.25, 0.35],
    [0.4, 0.1, 0.1, 0.4],
    [0.25, 0.25, 0.25, 0.25],
  ];
  const bulk = [["gene", ...fractions.map((_, i) => `bulk${i + 1}`)]];
  for (let g = 0; g < sigGenes.length; g++) {
    const sig = types.map((_, t) => (g % 4 === t ? 40 : 1));
    bulk.push([sigGenes[g], ...fractions.map((f) => (f.reduce((s, w, t) => s + w * sig[t], 0) * (1 + normal(rng) * 0.01)).toFixed(3))]);
  }
  await writeSku("bulk-bridge-v1", { "bulk.tsv": tsv(bulk), "signature.tsv": tsv(signature) });

  const motif = "TTCCGGGAA";
  const seqRecords = Array.from({ length: 8 }, (_, i) => {
    const bases = ["A", "C", "G", "T"];
    const chars = Array.from({ length: 220 }, () => bases[Math.floor(rng() * 4)]);
    if (i < 6) {
      const at = 30 + i * 20;
      motif.split("").forEach((b, k) => {
        chars[at + k] = b;
      });
    }
    return { id: `seq${i + 1}`, seq: chars.join("") };
  });
  await writeSku("tf-motif-v1", {
    "sequences.fasta": fasta(seqRecords),
    "motifs.tsv": tsv([["name", "iupac"], ["STAT_like", "TTCCNGGAA"]]),
  });

  const codon = "GCT".repeat(45);
  const plasmid = `ACGTACGTGAATTCACGT${"ATG"}${codon}TAA${"C".repeat(80)}GGATCC${"A".repeat(40)}`;
  await writeSku("molbio-clone-v1", {
    "plasmid.fasta": fasta([{ id: "demo_plasmid", seq: plasmid }]),
    "primers.tsv": tsv([
      ["name", "sequence"],
      ["fwd", "ATGCGTAAACGTACGTACGT"],
      ["rev", "GCTAGCTAGCTAGCTAGCTA"],
      ["probe", "GGCCAATTGGCCAATTGGCC"],
    ]),
  });

  const ref = "ATGGCTAGCTAGCTAGCTAGCTAGCGAATTCGGCTAGCTAGCTAGCTAGCTAGCTAA";
  const cloneRows = [["id", "sequence"]];
  for (let i = 0; i < 8; i++) cloneRows.push([`unedited_${i + 1}`, ref]);
  for (let i = 0; i < 8; i++) cloneRows.push([`indel_${i + 1}`, ref.slice(0, 20) + ref.slice(23)]);
  for (let i = 0; i < 8; i++) {
    const chars = ref.split("");
    chars[30] = "T";
    cloneRows.push([`sub_${i + 1}`, chars.join("")]);
  }
  await writeSku("crispr-edit-v1", {
    "reference.fasta": fasta([{ id: "amplicon", seq: ref }]),
    "clones.tsv": tsv(cloneRows),
  });

  console.log("wrote phase 1 demo inputs and reference gene sets");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
