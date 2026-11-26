# Cardiovascular System — Rare Disease Atlas Chapter

*Status: COMPLETE — all 10 diseases finished (2 via child tasks: PAH, vEDS; 8 in-task after the swarm-wide 500-child-task cap). All deliverables (9 sections, article.md, facts.json, genes/<slug>.json, kg.json, kg.html) are under `diseases/cardiovascular/<slug>/`.*

## Orphanet verification (prevalence < 1/2,000)

All 10 diseases are Orphanet-listed. Verified by web retrieval (Orphanet pages and the EBI OLS Ordo records, retrieved 2026-11-13):

| Disease | Orphanet | Orphanet prevalence | < 1/2,000 confirmed |
| --- | --- | --- | --- |
| Pulmonary arterial hypertension (idiopathic/heritable) | ORPHA:422 | 1-9 / 100,000 | Yes |
| Vascular Ehlers-Danlos syndrome | ORPHA:286 | 1-9 / 100,000 | Yes |
| Loeys-Dietz syndrome | ORPHA:60030 | Unknown (Orphanet field); literature estimate < 1/100,000 (PMID 32339686) | Caveat: Orphanet prevalence field is 'Unknown'; disease is rare |
| Brugada syndrome | ORPHA:130 | 1-5 / 10,000 | Yes |
| Catecholaminergic polymorphic ventricular tachycardia | ORPHA:3286 | 1-5 / 10,000 | Yes |
| Romano-Ward syndrome | ORPHA:101016 | 1-5 / 10,000 (~1/2,500) | Yes |
| Arrhythmogenic cardiomyopathy | ORPHA:247 | 1-5 / 10,000 | Yes |
| Williams-Beuren syndrome | ORPHA:904 | Birth/point prevalence 1-5 / 10,000 (Norway), 1-9 / 100,000 (Hong Kong) per Ordo | Yes |
| Hypoplastic left heart syndrome | ORPHA:2248 | Birth prevalence 1-5 / 10,000 (Europe, validated) | Yes |
| Left ventricular noncompaction | ORPHA:54260 | Unknown (Orphanet field) | Caveat: Orphanet prevalence field is 'Unknown'; disease is a rare cardiomyopathy |

No disease was substituted.

## Disease summaries (all 10 complete)

- **Pulmonary arterial hypertension** — Elevated pulmonary arterial resistance leading to right heart failure; 12 causal genes led by BMPR2 (AD, incomplete penetrance; AR for EIF2AK4); approved therapies across prostacyclin, endothelin, NO/cGMP and activin (sotatercept) pathways. Status: complete (child task).
- **Vascular Ehlers-Danlos syndrome** — COL3A1 (rarely COL1A1) connective-tissue disease with arterial/bowel/uterine rupture; no approved disease-specific therapy (celiprolol studied for prevention); 12 open trials. Status: complete (child task).
- **Loeys-Dietz syndrome** — TGFBR1/TGFBR2 (plus SMAD2/3, TGFB2/3) aneurysm syndrome with hypertelorism and bifid uvula; arterial tortuosity and early aneurysm rupture; no approved drug — surgical threshold lower than in Marfan (external aortic diameter ≥4.0 cm); 1 open trial. Status: complete.
- **Brugada syndrome** — SCN5A-led loss of sodium current (I_Na) causing ST-elevation and VF risk without structural disease; fever and sodium-channel drugs are provokers; no approved drug — ICD is the only proven therapy, quinidine/isoproterenol off-label; 3 open trials. Status: complete.
- **Catecholaminergic polymorphic ventricular tachycardia** — RYR2/CASQ2-driven adrenergically triggered polymorphic VT with normal heart structure; exercise and emotion provoke syncope/sudden death in children; no approved drug — nadolol/propranolol cornerstone, flecainide adjunct, LCSD for refractory cases; 3 open trials (incl. two gene-therapy programs). Status: complete.
- **Romano-Ward syndrome** — The non-syndromic congenital long-QT syndrome (KCNQ1, KCNH2, SCN5A-led; 10 genes); beta-blockers are the cornerstone, mexiletine for LQT3, LCSD and selective ICD for high risk; no approved disease-specific drug; 6 open trials. Status: complete.
- **Arrhythmogenic cardiomyopathy** — Desmosomal (PKP2, DSP, DSG2, DSC2, JUP, TMEM43) plus PLN/FLNC/LMNA fibro-fatty cardiomyopathy with ventricular arrhythmias and sudden-death risk in the young; no approved drug — beta-blockers first-line, ICD, endo-epicardial ablation; 13 open trials including three PKP2 gene-therapy programs and GSK-3 inhibition. Status: complete.
- **Williams-Beuren syndrome** — 7q11.23 (1.5-1.8 Mb) microdeletion with ELN haploinsufficiency causing supravalvular aortic stenosis in ~80%; neurodevelopmental/behavioral phenotype; no approved drug — surgical patch repair is the only definitive SVAS therapy; 4 open trials (incl. clemastine). Status: complete.
- **Hypoplastic left heart syndrome** — Hypoplastic left ventricle/aorta, lethal in infancy untreated; multifactorial genetics (SIN3A, PCDHA9, RBFOX2, LRP2 candidates); staged Norwood-Glenn-Fontan palliation, 15-year survival 48%; no approved drug; 8 open trials, mostly cell/regenerative therapy. Status: complete.
- **Left ventricular noncompaction** — Arrested myocardial compaction; genetically heterogeneous (TAZ, MYH7, TBX20, PRDM16, MIB1, PKP2, LMNA, LDB3, etc.); third most common pediatric cardiomyopathy; no approved disease-specific drug — GDMT, risk-stratified ICD, anticoagulation, transplant; 0 LVNC-specific open trials. Status: complete.

## Comparison table (all 10 diseases)

| Disease | Causal gene(s) | Inheritance | Approved therapy (yes/no) | Open trials (n) |
| --- | --- | --- | --- | --- |
| Pulmonary arterial hypertension | BMPR2, ACVRL1, ENG, GDF2, SMAD9, KCNK3, CAV1, KDR, SOX17, TBX4, ATP13A3, EIF2AK4 | Autosomal dominant (incomplete penetrance); AR for EIF2AK4 | Yes | 274 |
| Vascular Ehlers-Danlos syndrome | COL3A1, COL1A1 | Autosomal dominant (rare biallelic) | No | 12 |
| Loeys-Dietz syndrome | TGFBR1, TGFBR2, SMAD2, SMAD3, TGFB2, TGFB3 | Autosomal dominant | No | 1 |
| Brugada syndrome | SCN5A, CACNA1C, SCNN1A, SLMAP, SEMA3A, SCN2B, MAPRE2, PKP2 | Autosomal dominant (incomplete penetrance) | No | 3 |
| Catecholaminergic polymorphic ventricular tachycardia | RYR2, CASQ2, KCNJ2, TECRL, CALM1, TRDN | Autosomal dominant (RYR2); autosomal recessive (CASQ2) | No | 3 |
| Romano-Ward syndrome | KCNQ1, KCNH2, SCN5A, KCNE1, KCNE2, SCN4B, ANK2, CAV3, AKAP9, SNTA1 | Autosomal dominant (variable penetrance) | No | 6 |
| Arrhythmogenic cardiomyopathy | PKP2, DSP, DSG2, DSC2, JUP, TMEM43, ACTN2, LDB3, RYR2, TGFB3, PLN, FLNC, LMNA | Autosomal dominant (variable penetrance); AR forms (Naxos/Carvajal) | No | 13 |
| Williams-Beuren syndrome | ELN, GTF2IRD1, GTF2I, BAZ1B, CLIP2, LIMK1, NCF1, RFC2, FZD9 (contiguous deletion) | Autosomal dominant; vast majority de novo | No | 4 |
| Hypoplastic left heart syndrome | SIN3A, PCDHA9, RBFOX2, LRP2 (candidates; multifactorial) | Unknown; mostly sporadic | No | 8 |
| Left ventricular noncompaction | TAZ, MYH7, MYBPC3, ACTC1, TNNT2, TNNI3, MYL2, MYL3, LMNA, LDB3, DMD, TBX20, PRDM16, MIB1, PKP2, TPM1 | Heterogeneous: AD (most common), AR, X-linked recessive, mitochondrial | No | 0 |

Trial counts = active interventional studies (recruiting / not yet recruiting / active not recruiting / enrolling by invitation) on ClinicalTrials.gov, retrieved 2026-11-13, after removing false condition matches.

## Shared genes and pathways (cross-disease links)

Computed from `genes/<slug>.json` across all 10 cardiovascular diseases:

**Shared genes**
- **SCN5A** — Brugada syndrome ↔ Romano-Ward syndrome (loss of function in Brugada, gain of function in LQT3).
- **PKP2** — Brugada syndrome ↔ Arrhythmogenic cardiomyopathy ↔ Left ventricular noncompaction (desmosomal gene spanning electrical and structural phenotypes).
- **RYR2** — CPVT ↔ Arrhythmogenic cardiomyopathy (catecholaminergic ventricular arrhythmias in both).
- **TGFB3** — Loeys-Dietz syndrome ↔ Arrhythmogenic cardiomyopathy.
- **LMNA, LDB3** — Arrhythmogenic cardiomyopathy ↔ Left ventricular noncompaction (left-dominant, high-risk cardiomyopathy genes).

**Shared pathway: TGF-beta signaling** — Pulmonary arterial hypertension, vascular Ehlers-Danlos syndrome, Loeys-Dietz syndrome, Arrhythmogenic cardiomyopathy (TGFB3), and Left ventricular noncompaction (abnormally activated TGF-beta signaling in patient iPSC-CMs, PMC5042877). This is the largest pathway hub in the cardiovascular chapter and links vasculopathy (PAH, vEDS, LDS) to myocardial disease (ACM, LVNC).

**Cross-system link (relayed by the main task)** — Vascular Ehlers-Danlos syndrome ↔ Osteogenesis imperfecta (skeletal system): shared gene COL1A1 (COL3A1 remains the primary vEDS gene); applied in the vEDS article and knowledge graph.

All affected articles now carry reciprocal "Related diseases" cross-links, and the corresponding kg.json/kg.html files include the shared-gene/pathway triples. Both child tasks confirmed the reciprocal TGF-beta pathway links were applied: vEDS (six cross-disease links incl. PAH, LDS, ACM, LVNC) and PAH (Related diseases now lists vEDS, LDS, ACM, LVNC alongside Marfan syndrome).
