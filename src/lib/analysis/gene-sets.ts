/**
 * Curated human gene sets for offline enrichment.
 * Membership is a public-knowledge summary of Gene Ontology biological
 * processes (Gene Ontology Consortium, CC BY 4.0) plus pathway-style sets
 * that are NOT a KEGG or Reactome redistribution. Replace the GMT on the
 * server to use a licensed library; see docs/phase1-deploy.md.
 */
export type GeneSet = { id: string; description: string; genes: string[] };

function set(id: string, description: string, genes: string[]): GeneSet {
  return { id, description, genes };
}

export const CURATED_GENE_SETS: GeneSet[] = [
  set("GOBP_APOPTOTIC_PROCESS", "GO:0006915 apoptotic process (curated)", [
    "BAX", "BAK1", "BCL2", "BCL2L1", "CASP3", "CASP8", "CASP9", "CYCS", "APAF1", "TP53", "FAS", "FASLG", "BID", "BAD",
    "XIAP", "BIRC2", "BIRC3", "TNFRSF10A", "TNFRSF10B", "DIABLO", "PMAIP1", "BBC3",
  ]),
  set("GOBP_CELL_CYCLE", "GO:0007049 cell cycle (curated)", [
    "CDK1", "CDK2", "CDK4", "CDK6", "CCNA2", "CCNB1", "CCNB2", "CCND1", "CCNE1", "CDC20", "CDC25A", "CDC25C", "E2F1",
    "RB1", "CDKN1A", "CDKN1B", "CDKN2A", "MCM2", "MCM4", "PCNA", "MKI67", "PLK1", "AURKA", "AURKB", "BUB1",
  ]),
  set("GOBP_DNA_REPAIR", "GO:0006281 DNA repair (curated)", [
    "BRCA1", "BRCA2", "ATM", "ATR", "CHEK1", "CHEK2", "RAD51", "RAD50", "MRE11", "NBN", "XRCC1", "XRCC4", "PARP1",
    "MLH1", "MSH2", "MSH6", "PMS2", "ERCC1", "ERCC2", "XPA",
  ]),
  set("GOBP_INFLAMMATORY_RESPONSE", "GO:0006954 inflammatory response (curated)", [
    "IL1B", "IL6", "TNF", "CXCL8", "CCL2", "NFKB1", "RELA", "TLR4", "TLR2", "MYD88", "NLRP3", "IL1A", "PTGS2",
    "CXCL1", "CXCL2", "ICAM1", "VCAM1", "STAT3", "JUN", "FOS",
  ]),
  set("GOBP_T_CELL_ACTIVATION", "GO:0042110 T cell activation (curated)", [
    "CD3D", "CD3E", "CD3G", "CD4", "CD8A", "CD8B", "LCK", "ZAP70", "IL2", "IL2RA", "CD28", "CTLA4", "ICOS", "LAT",
    "FYN", "ITK", "GZMB", "PRF1", "IFNG", "TBX21",
  ]),
  set("GOBP_B_CELL_ACTIVATION", "GO:0042113 B cell activation (curated)", [
    "CD19", "CD79A", "CD79B", "MS4A1", "CD22", "PAX5", "BLNK", "SYK", "CD40", "CD40LG", "CR2", "BANK1", "TCL1A",
    "BLK", "IGKC", "IGHM",
  ]),
  set("GOBP_OXIDATIVE_PHOSPHORYLATION", "GO:0006119 oxidative phosphorylation (curated)", [
    "NDUFA1", "NDUFS1", "NDUFV1", "SDHA", "SDHB", "UQCRC1", "UQCRC2", "COX4I1", "COX5A", "COX6A1", "CYC1", "ATP5F1A",
    "ATP5F1B", "ATP5MC1", "ATP5PO",
  ]),
  set("GOBP_GLYCOLYSIS", "GO:0006096 glycolytic process (curated)", [
    "HK1", "HK2", "GPI", "PFKL", "PFKP", "ALDOA", "TPI1", "GAPDH", "PGK1", "PGAM1", "ENO1", "PKM", "LDHA", "SLC2A1",
    "PDK1",
  ]),
  set("GOBP_FATTY_ACID_METABOLIC", "GO:0006631 fatty acid metabolic process (curated)", [
    "ACACA", "FASN", "SCD", "ACLY", "ACADM", "ACADL", "CPT1A", "CPT2", "HADHA", "ECHS1", "PPARA", "SREBF1", "ACSL1",
    "FABP4", "CD36",
  ]),
  set("GOBP_ANGIOGENESIS", "GO:0001525 angiogenesis (curated)", [
    "VEGFA", "VEGFB", "KDR", "FLT1", "ANGPT1", "ANGPT2", "TEK", "FGF2", "PDGFB", "PDGFRB", "HIF1A", "NOS3", "EPAS1",
    "DLL4", "NOTCH1",
  ]),
  set("GOBP_EPITHELIAL_MESENCHYMAL", "GO:0001837 epithelial to mesenchymal transition (curated)", [
    "VIM", "CDH2", "CDH1", "SNAI1", "SNAI2", "TWIST1", "ZEB1", "ZEB2", "FN1", "MMP2", "MMP9", "TGFB1", "ACTA2",
    "COL1A1", "SPARC",
  ]),
  set("GOBP_INTERFERON_GAMMA", "GO:0034341 response to interferon-gamma (curated)", [
    "STAT1", "IRF1", "IRF9", "GBP1", "GBP2", "CXCL9", "CXCL10", "CXCL11", "IDO1", "HLA-A", "HLA-B", "B2M", "TAP1",
    "PSMB8", "PSMB9", "OAS1", "MX1", "IFIT1", "IFIT3",
  ]),
  set("GOBP_HYPOXIA", "GO:0001666 response to hypoxia (curated)", [
    "HIF1A", "EPAS1", "VEGFA", "SLC2A1", "LDHA", "PGK1", "ENO1", "CA9", "BNIP3", "EGLN1", "EGLN3", "PDK1", "ADM",
    "NDRG1", "ALDOA",
  ]),
  set("GOBP_P53_MEDIATED", "GO:0072331 signal transduction by p53 class mediator (curated)", [
    "TP53", "CDKN1A", "MDM2", "BAX", "BBC3", "PMAIP1", "GADD45A", "SESN1", "SESN2", "RRM2B", "FAS", "TNFRSF10B",
    "DDB2", "XPC", "CCNG1",
  ]),
  set("GOBP_MYC_TARGETS", "MYC-responsive biosynthetic genes (curated, not MSigDB)", [
    "MYC", "NCL", "NPM1", "CAD", "ODC1", "LDHA", "PKM", "MCM4", "MCM2", "EIF4E", "RPL8", "RPS6", "RPLP0", "HSPD1",
    "HSP90AB1", "NOLC1",
  ]),
  set("GOBP_MTORC1", "GO:0032006 TORC1 signaling (curated)", [
    "MTOR", "RPTOR", "MLST8", "RPS6KB1", "EIF4EBP1", "AKT1", "TSC1", "TSC2", "RHEB", "SLC7A5", "SLC3A2", "LDLR",
    "HMGCR", "IDH1", "MTHFD2",
  ]),
  set("GOBP_COMPLEMENT", "GO:0006956 complement activation (curated)", [
    "C1QA", "C1QB", "C1QC", "C1R", "C1S", "C2", "C3", "C4A", "C5", "C6", "C7", "C8A", "CFB", "CFD", "CFP", "SERPING1",
  ]),
  set("GOBP_COAGULATION", "GO:0007596 blood coagulation (curated)", [
    "F2", "F3", "F5", "F7", "F8", "F9", "F10", "F13A1", "PROC", "PROS1", "SERPINE1", "PLAT", "PLAU", "THBD", "VWF",
  ]),
  set("GOBP_XENOBIOTIC", "GO:0006805 xenobiotic metabolic process (curated)", [
    "CYP1A1", "CYP1A2", "CYP2E1", "CYP3A4", "CYP2C9", "CYP2D6", "GSTA1", "GSTM1", "GSTP1", "UGT1A1", "NAT2", "EPHX1",
    "AHR", "NQO1", "POR",
  ]),
  set("GOBP_CHOLESTEROL", "GO:0042632 cholesterol homeostasis (curated)", [
    "HMGCR", "HMGCS1", "LDLR", "SQLE", "MVD", "FDFT1", "DHCR7", "INSIG1", "SREBF2", "ABCA1", "ABCG1", "SCAP", "LSS",
    "FDPS",
  ]),
  set("GOBP_UNFOLDED_PROTEIN", "GO:0030968 endoplasmic reticulum unfolded protein response (curated)", [
    "ATF4", "ATF6", "XBP1", "HSPA5", "DDIT3", "EIF2AK3", "ERN1", "HSP90B1", "CALR", "CANX", "HERPUD1", "DNAJB9",
    "DNAJB11", "PDIA4",
  ]),
  set("GOBP_MITOTIC_SPINDLE", "GO:0007052 mitotic spindle organization (curated)", [
    "AURKA", "AURKB", "PLK1", "BUB1", "BUB1B", "CENPE", "KIF11", "KIF2C", "TPX2", "NUSAP1", "PRC1", "CDC20", "MAD2L1",
    "CCNB1",
  ]),
  set("PATH_TNFA_SIGNALING", "TNF-alpha signaling genes (curated pathway-style set, not KEGG)", [
    "TNF", "TNFAIP3", "NFKB1", "RELA", "NFKBIA", "CXCL1", "CXCL2", "ICAM1", "CCL2", "IL6", "PTGS2", "JUN", "FOS",
    "BIRC3", "TRAF1",
  ]),
  set("PATH_TGFB_SIGNALING", "TGF-beta signaling genes (curated pathway-style set, not KEGG)", [
    "TGFB1", "TGFBR1", "TGFBR2", "SMAD2", "SMAD3", "SMAD4", "SMAD7", "SERPINE1", "COL1A1", "CTGF", "ID1", "SKIL",
    "PMEPA1", "THBS1",
  ]),
  set("PATH_WNT_SIGNALING", "Wnt signaling genes (curated pathway-style set, not KEGG)", [
    "CTNNB1", "APC", "AXIN1", "AXIN2", "GSK3B", "MYC", "CCND1", "TCF7", "LEF1", "WNT3A", "FZD1", "LRP6", "DKK1", "NKD1",
  ]),
  set("PATH_NOTCH_SIGNALING", "Notch signaling genes (curated pathway-style set, not KEGG)", [
    "NOTCH1", "NOTCH2", "JAG1", "DLL1", "DLL4", "HES1", "HEY1", "RBPJ", "MAML1", "ADAM10", "PSEN1", "DTX1",
  ]),
  set("PATH_MAPK_CASCADE", "MAPK cascade genes (curated pathway-style set, not KEGG)", [
    "MAPK1", "MAPK3", "MAP2K1", "MAP2K2", "RAF1", "BRAF", "KRAS", "HRAS", "NRAS", "FOS", "JUN", "DUSP1", "DUSP6", "ELK1",
  ]),
  set("PATH_PI3K_AKT", "PI3K-AKT genes (curated pathway-style set, not KEGG)", [
    "PIK3CA", "PIK3CB", "AKT1", "AKT2", "PTEN", "PDPK1", "GSK3B", "FOXO1", "FOXO3", "BAD", "MTOR", "TSC2",
  ]),
  set("PATH_APOPTOSIS_CASCADE", "core apoptosis cascade (curated Reactome-style set, not a Reactome dump)", [
    "FAS", "FASLG", "CASP8", "BID", "BAX", "BAK1", "CYCS", "APAF1", "CASP9", "CASP3", "DIABLO", "XIAP",
  ]),
  set("PATH_INTERFERON_EFFECTORS", "interferon-stimulated effectors (curated)", [
    "STAT1", "IRF1", "MX1", "OAS1", "IFIT1", "IFIT3", "GBP1", "CXCL10", "IDO1", "PSMB8", "TAP1", "HLA-A",
  ]),
];

export function renderGmt(sets: GeneSet[] = CURATED_GENE_SETS): string {
  const header = [
    "# BioGenius curated human gene sets",
    "# GO biological-process memberships are summarized from public knowledge and attributed to the Gene Ontology Consortium (CC BY 4.0).",
    "# PATH_* rows are curated pathway-style sets. This file is not a KEGG or Reactome redistribution.",
    "# GMT columns: set id, description, gene symbols...",
  ];
  const body = sets.map((s) => [s.id, s.description, ...s.genes].join("\t"));
  return `${header.join("\n")}\n${body.join("\n")}\n`;
}

export function parseGmt(text: string): GeneSet[] {
  const sets: GeneSet[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.split("\t");
    if (parts.length < 3) continue;
    const genes = [...new Set(parts.slice(2).map((g) => g.trim().toUpperCase()).filter(Boolean))];
    if (genes.length) sets.push({ id: parts[0], description: parts[1], genes });
  }
  if (!sets.length) throw new Error("基因集 GMT 为空或无法解析");
  return sets;
}
