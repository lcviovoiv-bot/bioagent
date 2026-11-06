/* Target Atlas target detail content, transcribed from the archived capture:
 * _ui_capture/pages/ui__app_target_atlas__target_detail*.png/html (APP in AD).
 * The capture ships one loaded target summary; other cohort targets fall back to
 * the same layout with their cohort facts. */

export type TargetSummaryFact = {
  label: string;
  title: string;
  detail: string;
};

export type TargetSummary = {
  symbol: string;
  disease: string;
  description: string;
  facts: TargetSummaryFact[];
  admission: string[];
};

export type GwasRow = {
  study: string;
  variant: string;
  p: string;
  effect: string;
  locus: string;
  score: string;
};

export const APP_SUMMARY: TargetSummary = {
  symbol: "APP",
  disease: "AD",
  description:
    "Functions as a cell surface receptor and performs physiological functions on the surface of neurons relevant to neurite growth, neuronal adhesion and axonogenesis.",
  facts: [
    {
      label: "Genetics",
      title:
        "Direct inherited evidence links APP to AD, most strongly in particular alleles and familial dosage changes.",
      detail:
        "Protective A673T and APP duplication provide directionally informative but distinct genetic evidence.",
    },
    {
      label: "Therapeutic direction",
      title: "Evidence favors reducing target activity",
      detail:
        "Literature: Favor reducing excess or amyloidogenic APP activity in defined settings—not indiscriminate APP shutdown.",
    },
    {
      label: "Differential expression",
      title: "No quantified disease–control contrast available",
      detail: "No measured disease–control RNA comparison is available.",
    },
    {
      label: "Single-cell expression",
      title: "RNA detected in 83.8% of vein endothelial cells (800 cells)",
      detail:
        "Highest measured fraction in AD (dorsolateral prefrontal cortex) among populations of at least 10 cells. No disease–control change passes multiple-testing correction across 2 tested cell types.",
    },
    {
      label: "Literature",
      title:
        "The retained experiments test APP fragments, phosphorylation, knockdown and antisense reduction in distinct systems. NGF altered APP processing, but APP was a downstream readout rather than an isolated mediator of the intervention.",
      detail: "Cell studies; these experiments do not establish benefit in patients.",
    },
  ],
  admission: [
    "clinical programs in this disease",
    "common-variant genetics (GWAS)",
    "rare coding / Mendelian genetics",
    "literature nomination (curated full-text review)",
  ],
};

export const APP_PROFILE = {
  symbol: "APP",
  protein: "amyloid beta precursor protein",
  geneCards: "APP",
  openTargets: "ENSG00000142192",
  ensembl: "ENSG00000142192",
  aliases:
    "A4, AAA, ABETA, ABPP, AD1, AICD-50, AICD-57, AICD-59, AID(50), AID(57), AID(59), APPI, Abeta40, Abeta42, Alpha-CTF, Beta-APP40, Beta-APP42, Beta-CTF, C31, C80, C83, C99, CTFgamma, CVAP, N-APP, P3(40), P3(42), PN-II, PN2, PreA4, S-APP-beta (+23 more)",
  diseaseName: "Alzheimer's disease",
  genetics: [
    {
      label: "GWAS evidence score",
      value: "0.81",
      description: [
        "Calculated by Target Atlas from 12 eligible Open Targets evidence records for this disease and included subtypes.",
        "Combines locus-to-gene (L2G) scores: how strongly each genetic signal is assigned to this gene. Higher-scoring records contribute more.",
      ],
    },
    {
      label: "ClinVar evidence score",
      value: "0.93",
      description: [
        "Calculated by Target Atlas from 33 eligible Open Targets evidence records for this disease and included subtypes.",
        "Combines Open Targets evidence scores for eligible ClinVar germline variant assertions, supplied through the European Variation Archive.",
      ],
    },
    {
      label: "Curated Mendelian evidence score",
      value: "0.96",
      description: [
        "Calculated by Target Atlas from 15 eligible Open Targets evidence records for this disease and included subtypes.",
        "Pools Open Targets evidence scores from UniProt variants and Orphanet: curated gene or variant links to inherited disease.",
      ],
    },
  ],
  gwasRows: [
    {
      study:
        "Related evidence row 1 of 3 · same publication and lead variant — Alzheimer's disease, proxy Alzheimer's disease or related dementias — GCST90704646 · PMID 42237039 — Disease term: Alzheimer disease",
      variant: "rs215448121_26101558_C_T — SuSiE-inf credible set",
      p: "1.96e-14",
      effect:
        "Posterior β +0.00773 per T allele. SuSiE-inf fine-mapped posterior β +0.00773155 per T allele. A fine-mapping posterior is not a marginal association estimate; it is not converted to an odds ratio. See the P value for strength.",
      locus: "0.77 · top-ranked gene",
      score: "Counted (proxy) — Counted in the genetics score (Open Targets 26.09) as proxy: broader phenotype",
    },
    {
      study:
        "Related evidence row 2 of 3 · same publication and lead variant — Alzheimer's disease or related dementias — GCST90704647 · PMID 42237039 — Disease term: Alzheimer disease",
      variant: "rs215448121_26101558_C_T — SuSiE-inf credible set",
      p: "3.51e-14",
      effect:
        "Posterior β +0.00721 per T allele. SuSiE-inf fine-mapped posterior β +0.00720727 per T allele. A fine-mapping posterior is not a marginal association estimate; it is not converted to an odds ratio. See the P value for strength.",
      locus: "0.85 · top-ranked gene",
      score: "Counted (proxy) — Counted in the genetics score (Open Targets 26.09) as proxy: broader phenotype",
    },
    {
      study:
        "Related evidence row 3 of 3 · same publication and lead variant — Alzheimer's disease — GCST90704648 · PMID 42237039 — Disease term: Alzheimer disease",
      variant: "rs215448121_26101558_C_T — SuSiE-inf credible set",
      p: "3.37e-9",
      effect:
        "Posterior β +0.0144 per T allele. SuSiE-inf fine-mapped posterior β +0.014361 per T allele. A fine-mapping posterior is not a marginal association estimate; it is not converted to an odds ratio. See the P value for strength.",
      locus: "0.65 · top-ranked gene",
      score: "Counted — Counted in the genetics score (Open Targets 26.09) as disease genetics",
    },
    {
      study:
        "Related evidence row 1 of 2 · same publication and lead variant — Alzheimer disease — FINNGEN_R12_G6_ALZHEIMER · PMID 36653562 — Disease term: Alzheimer disease",
      variant: "rs6375084721_25897620_C_T — SuSie credible set",
      p: "5.48e-14",
      effect:
        "Posterior β -0.481 per T allele. SuSie fine-mapped posterior β -0.48085 per T allele (posterior SD 0.136737). A fine-mapping posterior is not a marginal association estimate; it is not converted to an odds ratio. See the P value for strength.",
      locus: "0.84 · top-ranked gene",
      score: "Counted — Counted in the genetics score (Open Targets 26.09) as disease genetics",
    },
    {
      study:
        "Alzheimer's disease — GCST012182 · PMID 34099642 — Disease term: Alzheimer disease",
      variant: "rs215448121_26101558_C_T — PICS credible set",
      p: "1.00e-11",
      effect:
        "OR 0.95 per C allele (95% CI 0.94–0.96; as curated). GWAS Catalog curated odds ratio 0.95 per copy of C allele; curated interval [0.94-0.96]. As curated by the GWAS Catalog; allele orientation not verified against summary statistics.",
      locus: "0.82 · top-ranked gene",
      score: "Counted — Counted in the genetics score (Open Targets 26.09) as disease genetics",
    },
    {
      study:
        "Related evidence row 1 of 2 · same publication and lead variant — Alzheimer's disease or related dementias — GCST90704647 · PMID 42237039 — Disease term: Alzheimer disease",
      variant: "rs1170176621_25875419_C_G — SuSiE-inf credible set",
      p: "4.27e-7",
      effect:
        "Posterior β -0.00479 per G allele. SuSiE-inf fine-mapped posterior β -0.004795 per G allele. A fine-mapping posterior is not a marginal association estimate; it is not converted to an odds ratio. See the P value for strength.",
      locus: "0.12 · signal led by ATP5PF (0.56)",
      score: "Not counted — Not counted: signal assigned to another gene (not the top L2G gene and L2G below 0.5)",
    },
  ] as GwasRow[],
  baseline: {
    tau: "0.17",
    tauNote: "0 = ubiquitous, 1 = tissue-restricted",
    specificityClass: "Ubiquitous",
    topTissue: "Brain",
    topTissueNote: "548.2 TPM (median)",
    organs: "27/27",
    organsNote: "organs with detectable expression",
    organRows: [
      ["Brain", "548.2"],
      ["Thyroid", "510.5"],
      ["Artery", "470.8"],
      ["Kidney", "398.6"],
      ["Adrenal", "354.4"],
      ["Bladder", "344.0"],
      ["Lung", "330.3"],
      ["Breast", "328.8"],
      ["Esophagus", "311.3"],
      ["Ovary", "305.5"],
      ["Salivary", "304.9"],
      ["Uterus", "304.6"],
      ["Adipose", "280.2"],
      ["Colon", "260.9"],
      ["Skin", "254.2"],
      ["Vagina", "190.0"],
      ["Pituitary", "185.9"],
      ["Prostate", "182.1"],
      ["Small Int", "169.2"],
      ["Heart", "168.2"],
      ["Stomach", "131.0"],
      ["Testis", "123.8"],
      ["Spleen", "118.5"],
      ["Pancreas", "76.9"],
      ["Liver", "62.8"],
      ["Muscle", "35.3"],
      ["Blood", "17.7"],
    ] as [string, string][],
  },
  reactome: {
    pathways: "20",
    areas: "8",
    groups: [
      ["Disease (4)", ["Deregulated CDK5 triggers multiple neurodegenerative pathways in Alzheimer's disease models R-HSA-8862803", "Aggregated β-amyloid interacts with fibrinogen R-HSA-9936686", "Aggregated β-amyloid induces FXII autocatalysis R-HSA-9936900", "Purinergic signaling in leishmaniasis infection R-HSA-9660826"]],
      ["Extracellular matrix organization (1)", ["ECM proteoglycans R-HSA-3000178"]],
      ["Hemostasis (2)", ["Platelet degranulation R-HSA-114608", "Regulation of clotting cascade R-HSA-9769739"]],
      ["Immune System (4)", ["Advanced glycosylation endproduct receptor signaling R-HSA-879415", "TRAF6 mediated NF-kB activation R-HSA-933542", "TAK1-dependent IKK and NF-kappa-B activation R-HSA-445989", "The NLRP3 inflammasome R-HSA-844456"]],
    ] as [string, string[]][],
  },
  dlpfc: [
    ["Top AD cell type", "Vein Endothelial Cell", "83.8% expressing"],
    ["Microglia", "26.2%", "pct expressing"],
    ["Neuron max", "79.3%", "max across neuronal labels"],
    ["Astrocyte", "33.3%", "pct expressing"],
    ["Oligo / OPC max", "78.2%", "max across oligodendrocyte labels"],
  ] as [string, string, string][],
  publishedAtlas: [
    ["26", "DEG rows"],
    ["5", "cell types"],
    ["1", "sources"],
    ["0.25", "max |effect|"],
    ["11 up / 15 down", "direction"],
  ] as [string, string][],
  safety: [
    ["LOEUF Score", "0.41 — Constrained"],
    ["LoF Observed/Expected", "0.303"],
    ["Missense O/E", "0.806"],
    ["DepMap essentiality", "Non-essential"],
    ["Mean Gene Effect", "0.078 (1258 screens)"],
  ] as [string, string][],
  gaps: [
    "The strong genetics are rare autosomal-dominant coding mutations/duplications; the common-variant effect is small and protective (rs2154481 OR 0.95, p 1.96e-14), so common-population targeting leans on the downstream Abeta hypothesis, not APP genetics.",
    "Approved anti-Abeta mAbs (lecanemab, donanemab) deliver only modest slowing with ARIA (edema/microhemorrhage) risk — an efficacy ceiling and a safety-monitoring burden remain unsolved.",
    "Direct APP-lowering / upstream secretase modulation has no approved agent, and BACE1 inhibitors failed (cognitive worsening) — the production node is still under-drugged.",
    "APP mRNA is only modestly up in AD neurons (+0.49 log2FC, padj 0.0063, GSE5281) — expression is a weak patient-stratification biomarker.",
  ],
  opportunities: [
    "Fully validated pathway (lecanemab, donanemab, aducanumab approved) de-risks the amyloid axis — earlier/prevention dosing and combinations are the frontier (analytical).",
    "ADAD, APP-duplication and Down-syndrome cohorts are genetically defined populations for prevention trials with unambiguous target-engagement readouts.",
    "Attack production + clearance together: Notch-sparing GSMs (RG6289) plus an anti-Abeta antibody.",
  ],
};

const FALLBACK_SUMMARY = (symbol: string): TargetSummary => ({
  symbol,
  disease: "AD",
  description:
    "This target is part of the Alzheimer's Disease cohort. Its captured summary is not included in the archived app state; the cohort membership below is taken from the target profile.",
  facts: [],
  admission: APP_SUMMARY.admission,
});

export function summaryFor(symbol: string): TargetSummary {
  return symbol === APP_SUMMARY.symbol ? APP_SUMMARY : FALLBACK_SUMMARY(symbol);
}
