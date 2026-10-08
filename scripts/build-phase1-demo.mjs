/**
 * Rebuild bundled Phase 1 demo tables and the curated offline gene-set library.
 * Run: node scripts/build-phase1-demo.mjs
 *
 * Gene sets are a curated subset of well-known pathway membership for offline
 * ORA/GSEA. They are not an official GO / KEGG / Reactome / MSigDB redistribution.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rng) {
  const u = Math.max(1e-12, rng());
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function write(rel, text) {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text.endsWith("\n") ? text : text + "\n", "utf8");
  console.log("wrote", rel);
}

const SETS = {
  go: [
    ["APOPTOTIC_PROCESS", "GO:0006915 apoptotic process (curated)", ["BAX", "BAK1", "CASP3", "CASP8", "CASP9", "TP53", "BBC3", "PMAIP1", "FAS", "BID", "CYCS", "APAF1", "BCL2", "BCL2L1", "XIAP"]],
    ["CELL_CYCLE", "GO:0007049 cell cycle (curated)", ["MKI67", "TOP2A", "CDK1", "CCNB1", "CCNA2", "PCNA", "MCM2", "BUB1", "AURKA", "PLK1", "CDC20", "CCNB2", "MCM4", "E2F1", "FOXM1"]],
    ["INTERFERON_SIGNALING", "GO:0060337 type I interferon signaling (curated)", ["STAT1", "IRF1", "CXCL10", "IFNG", "MX1", "OAS1", "ISG15", "IFI6", "GBP1", "CD274", "TAP1", "PSMB9", "IRF7", "IFI44"]],
    ["GLYCOLYSIS", "GO:0006096 glycolytic process (curated)", ["HK2", "PFKP", "PKM", "LDHA", "SLC2A1", "ENO1", "GAPDH", "PGK1", "ALDOA", "GPI", "PFKL", "TPI1"]],
    ["DNA_REPAIR", "GO:0006281 DNA repair (curated)", ["BRCA1", "BRCA2", "ATM", "ATR", "RAD51", "XRCC1", "PARP1", "MLH1", "MSH2", "CHEK1", "CHEK2", "RAD50"]],
    ["INFLAMMATORY_RESPONSE", "GO:0006954 inflammatory response (curated)", ["IL6", "IL1B", "TNF", "CXCL8", "CCL2", "NFKB1", "RELA", "PTGS2", "IL10", "CXCL1"]],
    ["OXIDATIVE_PHOSPHORYLATION", "GO:0006119 oxidative phosphorylation (curated)", ["NDUFA1", "NDUFS1", "SDHA", "UQCRC1", "COX5A", "COX4I1", "ATP5F1A", "ATP5F1B", "CYC1", "NDUFV1"]],
    ["T_CELL_ACTIVATION", "GO:0042110 T cell activation (curated)", ["CD3D", "CD3E", "CD8A", "CD4", "LCK", "ZAP70", "IL2", "IL2RA", "GZMB", "PRF1"]],
    ["B_CELL_ACTIVATION", "GO:0042113 B cell activation (curated)", ["MS4A1", "CD79A", "CD79B", "CD19", "CD74", "PAX5", "BANK1", "BLK"]],
    ["EPITHELIAL_MESENCHYMAL", "GO:0001837 epithelial to mesenchymal transition (curated)", ["VIM", "CDH2", "SNAI1", "SNAI2", "ZEB1", "TWIST1", "FN1", "MMP2", "MMP9", "CDH1"]],
    ["ANGIOGENESIS", "GO:0001525 angiogenesis (curated)", ["VEGFA", "KDR", "FLT1", "ANGPT1", "ANGPT2", "TEK", "PECAM1", "VWF"]],
    ["P53_PATHWAY", "GO:0006977 DNA damage response, p53 (curated)", ["TP53", "CDKN1A", "MDM2", "BAX", "GADD45A", "BBC3", "SESN1", "RRM2B"]],
  ],
  kegg: [
    ["hsa04210", "KEGG Apoptosis (curated subset)", ["BAX", "BAK1", "CASP3", "CASP8", "CASP9", "TP53", "BID", "CYCS", "APAF1", "BCL2", "XIAP", "FAS"]],
    ["hsa04110", "KEGG Cell cycle (curated subset)", ["CDK1", "CCNB1", "CCNA2", "MCM2", "BUB1", "PLK1", "CDC20", "E2F1", "PCNA", "MCM4"]],
    ["hsa04630", "KEGG JAK-STAT signaling (curated subset)", ["STAT1", "IFNG", "IL6", "IL2", "IL2RA", "JAK1", "JAK2", "STAT3", "SOCS1", "IRF1"]],
    ["hsa00010", "KEGG Glycolysis / Gluconeogenesis (curated subset)", ["HK2", "PFKP", "PKM", "LDHA", "ENO1", "GAPDH", "PGK1", "ALDOA", "GPI", "TPI1"]],
    ["hsa04064", "KEGG NF-kappa B signaling (curated subset)", ["NFKB1", "RELA", "TNF", "IL1B", "CXCL8", "PTGS2", "BCL2", "XIAP"]],
    ["hsa04151", "KEGG PI3K-Akt signaling (curated subset)", ["AKT1", "PIK3CA", "MTOR", "PTEN", "GSK3B", "MYC", "VEGFA", "CDKN1A"]],
    ["hsa05200", "KEGG Pathways in cancer (curated subset)", ["TP53", "MYC", "KRAS", "EGFR", "PIK3CA", "PTEN", "CDKN1A", "VEGFA", "BRCA1"]],
    ["hsa04668", "KEGG TNF signaling (curated subset)", ["TNF", "NFKB1", "RELA", "CASP8", "CASP3", "IL6", "CXCL1", "CCL2"]],
  ],
  reactome: [
    ["R-HSA-109581", "Reactome Apoptosis (curated subset)", ["BAX", "BAK1", "CASP3", "CASP8", "CASP9", "BID", "CYCS", "APAF1", "XIAP"]],
    ["R-HSA-69278", "Reactome Cell Cycle (curated subset)", ["MKI67", "CDK1", "CCNB1", "CCNA2", "PCNA", "MCM2", "BUB1", "PLK1", "CDC20"]],
    ["R-HSA-913531", "Reactome Interferon Signaling (curated subset)", ["STAT1", "IRF1", "MX1", "OAS1", "ISG15", "IFI6", "GBP1", "IRF7", "TAP1"]],
    ["R-HSA-70171", "Reactome Glycolysis (curated subset)", ["HK2", "PFKP", "PKM", "LDHA", "ENO1", "GAPDH", "PGK1", "ALDOA"]],
    ["R-HSA-73894", "Reactome DNA Repair (curated subset)", ["BRCA1", "BRCA2", "ATM", "RAD51", "PARP1", "MLH1", "MSH2", "CHEK1"]],
    ["R-HSA-1280215", "Reactome Cytokine Signaling (curated subset)", ["IL6", "TNF", "IFNG", "STAT1", "STAT3", "IL1B", "CXCL10", "CCL2"]],
  ],
};

function gmt(rows) {
  const header = "# BioGenius curated offline sets for air-gapped ORA/GSEA. Not an official database dump.\n";
  return header + rows.map(([id, desc, genes]) => [id, desc, ...genes].join("\t")).join("\n") + "\n";
}

write("data/genesets/go_bp.gmt", gmt(SETS.go));
write("data/genesets/kegg_lite.gmt", gmt(SETS.kegg));
write("data/genesets/reactome_lite.gmt", gmt(SETS.reactome));

const lr = [
  ["ligand", "receptor", "pathway"],
  ["IFNG", "IFNGR1", "interferon"],
  ["IFNG", "IFNGR2", "interferon"],
  ["TNF", "TNFRSF1A", "tnf"],
  ["TNF", "TNFRSF1B", "tnf"],
  ["IL6", "IL6R", "jak-stat"],
  ["IL2", "IL2RA", "jak-stat"],
  ["IL2", "IL2RB", "jak-stat"],
  ["CXCL10", "CXCR3", "chemokine"],
  ["CXCL8", "CXCR2", "chemokine"],
  ["CXCL12", "CXCR4", "chemokine"],
  ["CCL2", "CCR2", "chemokine"],
  ["CCL5", "CCR5", "chemokine"],
  ["CD40LG", "CD40", "tnfsf"],
  ["FASLG", "FAS", "apoptosis"],
  ["TGFB1", "TGFBR1", "tgf"],
  ["TGFB1", "TGFBR2", "tgf"],
  ["VEGFA", "KDR", "angiogenesis"],
  ["VEGFA", "FLT1", "angiogenesis"],
  ["PDGFA", "PDGFRA", "growth"],
  ["EGF", "EGFR", "growth"],
  ["GZMB", "IGF2R", "cytotoxic"],
  ["CD274", "PDCD1", "checkpoint"],
  ["CD80", "CD28", "costim"],
  ["CD86", "CTLA4", "checkpoint"],
  ["ICAM1", "ITGAL", "adhesion"],
  ["MIF", "CD74", "cytokine"],
  ["SPP1", "CD44", "matrix"],
  ["FN1", "ITGB1", "matrix"],
  ["JAG1", "NOTCH1", "notch"],
  ["DLL4", "NOTCH1", "notch"],
];
write("data/genesets/ligand_receptor.tsv", lr.map((r) => r.join("\t")).join("\n"));

const enzymes = [
  ["enzyme", "site"],
  ["EcoRI", "GAATTC"],
  ["BamHI", "GGATCC"],
  ["HindIII", "AAGCTT"],
  ["XhoI", "CTCGAG"],
  ["NotI", "GCGGCCGC"],
  ["BsaI", "GGTCTC"],
  ["XbaI", "TCTAGA"],
  ["PstI", "CTGCAG"],
  ["SalI", "GTCGAC"],
  ["KpnI", "GGTACC"],
  ["NcoI", "CCATGG"],
  ["NdeI", "CATATG"],
  ["SpeI", "ACTAGT"],
  ["SacI", "GAGCTC"],
];
write("data/genesets/restriction_enzymes.tsv", enzymes.map((r) => r.join("\t")).join("\n"));

function degRow(gene, baseMean, log2fc, pvalue, padj) {
  return `${gene}\t${baseMean.toFixed(2)}\t${log2fc.toFixed(4)}\t${pvalue.toExponential(3)}\t${padj.toExponential(3)}`;
}

const rng = mulberry32(20261008);
const plantedUp = [
  ...SETS.go[0][2],
  ...SETS.go[1][2],
  ...SETS.go[2][2],
];
const plantedDown = [...SETS.go[3][2], ...SETS.go[4][2]];
const planted = new Set([...plantedUp, ...plantedDown]);
const lines = ["gene\tbaseMean\tlog2FC\tpvalue\tpadj"];
for (const gene of plantedUp) {
  const fc = 1.4 + rng() * 2.4;
  const p = Math.pow(10, -3 - rng() * 5);
  lines.push(degRow(gene, 80 + rng() * 2000, fc, p, p * 8));
}
for (const gene of plantedDown) {
  const fc = -1.3 - rng() * 2.2;
  const p = Math.pow(10, -2.5 - rng() * 4);
  lines.push(degRow(gene, 40 + rng() * 1500, fc, p, p * 10));
}
for (let i = 1; i <= 180; i++) {
  const gene = `BG${String(i).padStart(4, "0")}`;
  const fc = normal(rng) * 0.28;
  const p = 0.2 + rng() * 0.79;
  lines.push(degRow(gene, 5 + rng() * 800, fc, p, Math.min(1, p * 1.05)));
}
// A few mild non-pathway genes so the volcano has a shoulder, not only two spikes.
for (let i = 1; i <= 24; i++) {
  const gene = `MID${String(i).padStart(3, "0")}`;
  const fc = (rng() < 0.5 ? -1 : 1) * (0.6 + rng() * 0.5);
  const p = 0.02 + rng() * 0.2;
  lines.push(degRow(gene, 20 + rng() * 400, fc, p, Math.min(1, p * 2)));
}
write("data/demo/deg.tsv", lines.join("\n"));
console.log("deg genes", lines.length - 1, "planted", planted.size);

function exprMatrix({ genes, samples, signal }) {
  const header = ["gene", ...samples].join("\t");
  const rows = genes.map((gene) => {
    const vals = samples.map((sample, j) => {
      const base = signal(gene, sample, j);
      const noise = Math.max(0, base + normal(rng) * Math.sqrt(base + 1) * 0.15);
      return Math.round(noise * 100) / 100;
    });
    return [gene, ...vals].join("\t");
  });
  return [header, ...rows].join("\n");
}

const exprGenes = ["TP53", "MYC", "CDK1", "MKI67", "STAT1", "MX1", "LDHA", "PKM", "GAPDH", "ACTB", "B2M", "VIM", "CDH1", "IL6", "TNF", "VEGFA", "BRCA1", "PTEN", "EGFR", "KRAS"];
const exprSamples = ["C1", "C2", "C3", "C4", "T1", "T2", "T3", "T4"];
write(
  "data/demo/phase1/expression.tsv",
  exprMatrix({
    genes: exprGenes,
    samples: exprSamples,
    signal: (gene, _sample, j) => {
      const treat = j >= 4;
      const cycle = new Set(["CDK1", "MKI67", "MYC"]);
      const immune = new Set(["STAT1", "MX1", "IL6", "TNF"]);
      const house = new Set(["GAPDH", "ACTB", "B2M"]);
      if (house.has(gene)) return 400;
      if (cycle.has(gene)) return treat ? 280 : 40;
      if (immune.has(gene)) return treat ? 220 : 30;
      if (gene === "LDHA" || gene === "PKM") return treat ? 50 : 200;
      return 80 + (treat ? 10 : 0);
    },
  }),
);
write(
  "data/demo/phase1/expression_meta.tsv",
  ["sample\tgroup", ...exprSamples.map((s) => `${s}\t${s.startsWith("T") ? "treat" : "ctrl"}`)].join("\n"),
);

const surv = ["sample\ttime\tevent\tgroup"];
for (let i = 1; i <= 40; i++) {
  const t = Math.max(0.4, -Math.log(Math.max(1e-6, rng())) * 28);
  const event = t < 36 ? 1 : 0;
  surv.push(`C${String(i).padStart(2, "0")}\t${Math.min(t, 36).toFixed(2)}\t${event}\tctrl`);
}
for (let i = 1; i <= 40; i++) {
  const t = Math.max(0.4, -Math.log(Math.max(1e-6, rng())) * 10);
  const event = t < 24 ? 1 : 0;
  surv.push(`T${String(i).padStart(2, "0")}\t${Math.min(t, 36).toFixed(2)}\t${event}\ttreat`);
}
write("data/demo/phase1/survival.tsv", surv.join("\n"));

const cellTypes = [
  ["T_cell", ["CD3D", "CD3E", "CD8A", "IL7R", "GZMB"]],
  ["B_cell", ["MS4A1", "CD79A", "CD79B", "CD74", "BANK1"]],
  ["Monocyte", ["LYZ", "CD14", "S100A8", "S100A9", "FCGR3A"]],
];
const shared = ["GAPDH", "ACTB", "B2M", "MALAT1", "RPLP0"];
const noiseGenes = Array.from({ length: 16 }, (_, i) => `RG${String(i + 1).padStart(2, "0")}`);
const scrnaGenes = [...new Set([...cellTypes.flatMap((c) => c[1]), ...shared, ...noiseGenes])];
const cells = [];
for (const [type] of cellTypes) {
  for (let i = 1; i <= 50; i++) cells.push(`${type}_${String(i).padStart(2, "0")}`);
}
const scrnaHeader = ["gene", ...cells].join("\t");
const scrnaRows = scrnaGenes.map((gene) => {
  const vals = cells.map((cell) => {
    const type = cell.replace(/_\d+$/, "");
    const markers = cellTypes.find((c) => c[0] === type)[1];
    let mean = 0.4;
    if (shared.includes(gene)) mean = 18;
    else if (markers.includes(gene)) mean = 22;
    else if (cellTypes.some((c) => c[1].includes(gene))) mean = 0.3;
    else mean = 1.2;
    const count = Math.max(0, Math.round(mean + normal(rng) * Math.sqrt(mean)));
    return String(count);
  });
  return [gene, ...vals].join("\t");
});
write("data/demo/phase1/scrna_counts.tsv", [scrnaHeader, ...scrnaRows].join("\n"));

const protGenes = ["TP53", "MYC", "CDK1", "STAT1", "LDHA", "GAPDH", "ACTB", "VIM", "EGFR", "PTEN", "BRCA1", "VEGFA", "IL6", "TNF", "PKM", "ENO1", "PCNA", "MKI67", "BCL2", "BAX"];
for (let i = 1; i <= 40; i++) protGenes.push(`P${String(i).padStart(3, "0")}`);
const protSamples = ["A1", "A2", "A3", "B1", "B2", "B3"];
write(
  "data/demo/phase1/protein_intensity.tsv",
  exprMatrix({
    genes: protGenes,
    samples: protSamples,
    signal: (gene, _s, j) => {
      const b = j >= 3;
      const changed = ["TP53", "MYC", "CDK1", "STAT1", "MKI67", "PCNA", "BAX", "IL6"].includes(gene);
      const down = ["LDHA", "PKM", "ENO1", "VIM"].includes(gene);
      if (gene === "GAPDH" || gene === "ACTB") return 1e6;
      if (changed) return b ? 8e5 : 1.2e5;
      if (down) return b ? 1e5 : 7e5;
      return 2e5;
    },
  }),
);
write(
  "data/demo/phase1/protein_meta.tsv",
  ["sample\tgroup", ...protSamples.map((s) => `${s}\t${s.startsWith("B") ? "tumor" : "normal"}`)].join("\n"),
);

const modA = ["CDK1", "MKI67", "TOP2A", "PCNA", "CCNB1", "BUB1", "AURKA", "PLK1"];
const modB = ["STAT1", "MX1", "ISG15", "OAS1", "IRF1", "CXCL10", "GBP1", "IFI6"];
const grnGenes = [...modA, ...modB, "GAPDH", "ACTB"];
const grnSamples = Array.from({ length: 16 }, (_, i) => `S${i + 1}`);
const latA = grnSamples.map(() => normal(rng));
const latB = grnSamples.map(() => normal(rng));
write(
  "data/demo/phase1/coexpression.tsv",
  [
    ["gene", ...grnSamples].join("\t"),
    ...grnGenes.map((gene) => {
      const vals = grnSamples.map((_, j) => {
        let v = 8 + normal(rng) * 0.4;
        if (modA.includes(gene)) v = 10 + latA[j] * 3 + normal(rng) * 0.25;
        if (modB.includes(gene)) v = 10 + latB[j] * 3 + normal(rng) * 0.25;
        return v.toFixed(3);
      });
      return [gene, ...vals].join("\t");
    }),
  ].join("\n"),
);

const substrates = [0.25, 0.5, 1, 2, 4, 8, 16, 32];
const kin = ["substrate_mM\tvelocity"];
for (const s of substrates) {
  for (let r = 1; r <= 3; r++) {
    const v = (120 * s) / (3.5 + s) + normal(rng) * 0.4;
    kin.push(`${s}\t${v.toFixed(4)}`);
  }
}
write("data/demo/phase1/kinetics.tsv", kin.join("\n"));

write(
  "data/demo/phase1/glycoprotein.fasta",
  `>DEMO_GLYCO human-like demo glycoprotein
MNSTAPNESQGGGNPTSSSTSSSTSSSTVVVVVVVVLLAANFTSTQGGGGSSSSSSSSGGGNASG
`,
);

write(
  "data/demo/phase1/plasmid.fasta",
  `>demo_plasmid_fragment
ATGAAAGAATTCGGTCTCGCGGCCGCAAGCTTGGATCCCTCGAGCATATGGTGGTCTCACCATGGACTAGTTAA
CCCGGGGAATTCGATCCATATGAAACCGGTCTCGAATTCAAGCTT
`,
);

const flowMarkers = ["CD3", "CD19", "CD14", "CD56"];
const flow = [["event", ...flowMarkers].join("\t")];
for (let i = 1; i <= 180; i++) {
  flow.push([`E${i}`, (8 + normal(rng) * 0.6).toFixed(3), (0.4 + Math.abs(normal(rng)) * 0.2).toFixed(3), (0.3 + Math.abs(normal(rng)) * 0.15).toFixed(3), (0.5 + Math.abs(normal(rng)) * 0.2).toFixed(3)].join("\t"));
}
for (let i = 181; i <= 320; i++) {
  flow.push([`E${i}`, (0.4 + Math.abs(normal(rng)) * 0.2).toFixed(3), (7.5 + normal(rng) * 0.5).toFixed(3), (0.4 + Math.abs(normal(rng)) * 0.2).toFixed(3), (0.4 + Math.abs(normal(rng)) * 0.2).toFixed(3)].join("\t"));
}
write("data/demo/phase1/flow_events.tsv", flow.join("\n"));

const assay = ["sample\tgroup\tIL2\tIFNG\tTNF"];
const groups = [
  ["healthy", 8, 12, 8],
  ["treated", 40, 55, 18],
  ["relapse", 15, 20, 35],
];
let n = 1;
for (const [group, il2, ifng, tnf] of groups) {
  for (let i = 0; i < 10; i++) {
    assay.push(
      [
        `P${n++}`,
        group,
        (il2 + normal(rng) * 2).toFixed(3),
        (ifng + normal(rng) * 3).toFixed(3),
        (tnf + normal(rng) * 2).toFixed(3),
      ].join("\t"),
    );
  }
}
write("data/demo/phase1/assay.tsv", assay.join("\n"));

const commGenes = ["IFNG", "IFNGR1", "TNF", "TNFRSF1A", "CXCL12", "CXCR4", "CD274", "PDCD1", "VEGFA", "KDR", "IL6", "IL6R", "CCL2", "CCR2", "CD40LG", "CD40", "GAPDH"];
const ctypes = ["T_cell", "Macrophage", "Fibroblast", "Tumor"];
const commSignal = {
  IFNG: [9, 0.2, 0.1, 0.2],
  IFNGR1: [0.4, 7, 2, 3],
  TNF: [2, 6, 0.3, 0.4],
  TNFRSF1A: [1, 1, 4, 5],
  CXCL12: [0.2, 0.3, 8, 0.4],
  CXCR4: [6, 1, 0.5, 4],
  CD274: [0.3, 2, 0.4, 8],
  PDCD1: [7, 0.4, 0.2, 0.3],
  VEGFA: [0.2, 1, 0.5, 9],
  KDR: [0.2, 0.4, 6, 0.5],
  IL6: [0.4, 8, 1, 2],
  IL6R: [3, 1, 2, 5],
  CCL2: [0.3, 7, 2, 0.4],
  CCR2: [1, 0.4, 0.3, 4],
  CD40LG: [6, 0.2, 0.1, 0.2],
  CD40: [0.3, 5, 0.4, 1],
  GAPDH: [8, 8, 8, 8],
};
write(
  "data/demo/phase1/celltype_expr.tsv",
  [
    ["gene", ...ctypes].join("\t"),
    ...commGenes.map((g) => [g, ...commSignal[g]].join("\t")),
  ].join("\n"),
);

console.log("phase1 demo data ready");
