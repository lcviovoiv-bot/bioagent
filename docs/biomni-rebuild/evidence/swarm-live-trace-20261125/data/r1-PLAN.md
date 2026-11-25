# Rare Disease Atlas — Agent Swarm Build (100 diseases × 9 aspects)

## Summary

Build a Rare Disease Atlas covering 100 Orphanet-listed rare diseases (prevalence < 1/2,000), 10 per organ system across 10 systems, with no disease repeated. A three-level agent swarm does the research: 10 organ-system tasks → 100 disease tasks → 900 aspect tasks (9 per disease). Each disease is written up as one article assembled from its 9 researched aspects, with a triplet-based knowledge graph visualized as an interactive HTML figure. Each organ system gets a chapter with a comparison table (causal gene, inheritance, approved therapy yes/no, number of open trials). The final atlas is one self-contained interactive HTML file: coverage/gap summary, links to every disease, and a section per organ system.

## The 100-disease list (proposed)

All are Orphanet-listed rare diseases; each system task re-verifies Orphanet listing and prevalence < 1/2,000 before research starts, and swaps a disease only if verification fails (reporting the swap).

- **Neurological**: Huntington disease; Amyotrophic lateral sclerosis; Dravet syndrome; Rett syndrome; Neurofibromatosis type 1; Tuberous sclerosis complex; Sturge-Weber syndrome; Alternating hemiplegia of childhood; Friedreich ataxia; Narcolepsy type 1
- **Neuromuscular**: Duchenne muscular dystrophy; Spinal muscular atrophy; Charcot-Marie-Tooth disease type 1A; Myotonic dystrophy type 1; Facioscapulohumeral muscular dystrophy; Myasthenia gravis; Nemaline myopathy; McArdle disease (GSD V); Multifocal motor neuropathy; Inclusion body myositis
- **Metabolic**: Phenylketonuria; Wilson disease; Tyrosinemia type 1; Maple syrup urine disease; Ornithine transcarbamylase deficiency; Glycogen storage disease type Ia (von Gierke); Methylmalonic acidemia; Classical homocystinuria; X-linked adrenoleukodystrophy; Glutaric aciduria type 1
- **Lysosomal**: Gaucher disease type 1; Fabry disease; Pompe disease; Mucopolysaccharidosis I (Hurler); Mucopolysaccharidosis II (Hunter); Sanfilippo syndrome type A; Niemann-Pick disease type C; CLN2 disease (Batten); Tay-Sachs disease; Nephropathic cystinosis
- **Mitochondrial**: MELAS; MERRF; Leber hereditary optic neuropathy; Leigh syndrome; Kearns-Sayre syndrome; NARP syndrome; MNGIE; Alpers-Huttenlocher syndrome; TK2-related mitochondrial DNA depletion syndrome; Barth syndrome
- **Haematological**: Sickle cell disease; Beta-thalassemia major; Hemophilia A; Hemophilia B; Paroxysmal nocturnal hemoglobinuria; Diamond-Blackfan anemia; Glanzmann thrombasthenia; Congenital thrombotic thrombocytopenic purpura; Pyruvate kinase deficiency; Congenital amegakaryocytic thrombocytopenia
- **Immunological**: Common variable immunodeficiency; X-linked agammaglobulinemia; Wiskott-Aldrich syndrome; X-linked severe combined immunodeficiency; 22q11.2 deletion syndrome; Chronic granulomatous disease; CD40 ligand deficiency; IPEX syndrome; Autoimmune lymphoproliferative syndrome; APECED
- **Skeletal**: Achondroplasia; Osteogenesis imperfecta; Autosomal recessive osteopetrosis; McCune-Albright syndrome; Cleidocranial dysplasia; Hypophosphatasia; Hereditary multiple osteochondromas; Spondyloepiphyseal dysplasia congenita; Diastrophic dysplasia; Marfan syndrome
- **Renal**: Alport syndrome; Nephronophthisis; Dent disease; Bartter syndrome; Gitelman syndrome; Atypical hemolytic uremic syndrome; Congenital nephrotic syndrome (Finnish type); Primary hyperoxaluria type 1; Cystinuria; Autosomal recessive polycystic kidney disease
- **Cardiovascular**: Pulmonary arterial hypertension (heritable/idiopathic); Vascular Ehlers-Danlos syndrome; Loeys-Dietz syndrome; Brugada syndrome; Catecholaminergic polymorphic ventricular tachycardia; Romano-Ward (congenital long QT) syndrome; Arrhythmogenic cardiomyopathy; Williams-Beuren syndrome; Hypoplastic left heart syndrome; Left ventricular noncompaction

## Steps

1. **Shared conventions (main task).** Write a conventions brief to the swarm workspace: output layout, the 9 aspect definitions, citation rules (only sources actually consulted — PubMed IDs, ClinicalTrials.gov NCT IDs, Orphanet/registry URLs; no invented identifiers), article template, and the triplet knowledge-graph format (subject–predicate–object triples over biomedical concepts: genes, proteins, pathways, symptoms, drugs, trials).
2. **Record the swarm structure and start the 10 system tasks** (structure below). Each system task: verifies its 10 diseases against Orphanet, starts its 10 disease tasks with per-disease briefs, monitors them, then writes its chapter with the comparison table (gene, inheritance, approved therapy yes/no, number of open trials) and flags shared genes/pathways among its diseases to the disease tasks so articles cross-link.
3. **Each disease task (100)** starts its **9 aspect tasks — one agent per aspect, all 9 launched in parallel** for maximum speed (genetics; epidemiology; clinical features; diagnosis; approved therapies; active clinical trials; natural history and prognosis; animal and cell models; patient organisations and registries). It then:
   - relays the causal gene(s) and inheritance from the genetics agent to the other 8 aspect agents as soon as genetics returns, so all sections use identical gene names and inheritance labels without delaying the parallel start;
   - cross-checks approved therapies vs active trials so no approved drug is listed as trial-only and no trial drug is called approved;
   - scans the shared gene-index folder for diseases (any system) sharing a gene or pathway and adds mutual cross-links between articles;
   - reviews all 9 sections, sends any section with missing or conflicting facts back to its aspect task for a fix, and only then writes the disease article;
   - extracts the triplet knowledge graph from the article's facts and renders it as a standalone interactive HTML visualization.
4. **Monitor and collect.** Track system tasks as they complete; handle any task that failed or was interrupted (a child the system interrupted is resumed automatically; a child stopped by the user is reported, not restarted). If a system task cannot start child tasks itself, it reports back and the main task starts that system's disease tasks directly — same structure, same briefs.
5. **Assemble the atlas (main task).** One self-contained interactive HTML file: opening summary of what is covered and where the gaps are (e.g., systems with no approved therapy, diseases with no open trials, missing registry data), a section per organ system with its chapter and comparison table, and every disease article with its embedded interactive knowledge graph, all cross-linked.
6. **Verify and deliver.** Check all 100 articles, 10 chapters, and 100 knowledge graphs exist and are non-empty; confirm the atlas renders and its links resolve; deliver the atlas plus the per-disease knowledge-graph files.

## Deliverables

- `report_rare-disease-atlas.html` — the self-contained interactive atlas (summary + gaps, 10 system sections with comparison tables, 100 disease articles, 100 embedded interactive knowledge graphs).
- `knowledge-graphs/<disease>.html` — 100 standalone interactive triplet knowledge-graph visualizations.
- Swarm workspace (`/mnt/swarm-workspace`): per-disease `sections/` (9 aspect reports), `article.md`, per-system `chapters/<system>.md`, and the gene index used for cross-links — the full audit trail.

## Assumptions

- English output; article length ~600–1,000 words per disease (9 concise sections), suited to a reference atlas rather than a textbook chapter.
- "Approved therapies" means regulatory-approved, disease-specific therapies (including gene/enzyme therapies); supportive care is noted but not counted as approved therapy in the comparison table.
- "Number of open trials" = recruiting/not-yet-recruiting/active interventional studies on ClinicalTrials.gov at research time, counted per disease.
- Each of the 9 aspects is its own agent task (900 level-3 agents), started in parallel by its disease task at runtime; the swarm structure below shows the 10 system tasks and 100 disease tasks explicitly, with the aspect layer noted on each system node.
- Scale: ~1,010 child tasks total, billed to the user. Starts may hit concurrent-task limits; the swarm schedules in waves automatically as slots free up, so the full build runs over multiple wake-up cycles rather than all at once.

## Compute

No heavy local compute: research is done by child tasks using web/literature retrieval; the atlas assembly is a local HTML build (minutes). The dominant cost is the child-task count itself (~1,010), which the user should be aware of before approval.

## Swarm structure

```swarm
{"tasks": [
  {"name": "Neurological system", "kind": "task", "stage": "Organ systems", "role": "Verify 10 diseases, start disease tasks, write chapter", "note": "Each disease task starts its own 9 aspect tasks"},
  {"name": "Neuromuscular system", "kind": "task", "stage": "Organ systems", "role": "Verify 10 diseases, start disease tasks, write chapter", "note": "Each disease task starts its own 9 aspect tasks"},
  {"name": "Metabolic system", "kind": "task", "stage": "Organ systems", "role": "Verify 10 diseases, start disease tasks, write chapter", "note": "Each disease task starts its own 9 aspect tasks"},
  {"name": "Lysosomal system", "kind": "task", "stage": "Organ systems", "role": "Verify 10 diseases, start disease tasks, write chapter", "note": "Each disease task starts its own 9 aspect tasks"},
  {"name": "Mitochondrial system", "kind": "task", "stage": "Organ systems", "role": "Verify 10 diseases, start disease tasks, write chapter", "note": "Each disease task starts its own 9 aspect tasks"},
  {"name": "Haematological system", "kind": "task", "stage": "Organ systems", "role": "Verify 10 diseases, start disease tasks, write chapter", "note": "Each disease task starts its own 9 aspect tasks"},
  {"name": "Immunological system", "kind": "task", "stage": "Organ systems", "role": "Verify 10 diseases, start disease tasks, write chapter", "note": "Each disease task starts its own 9 aspect tasks"},
  {"name": "Skeletal system", "kind": "task", "stage": "Organ systems", "role": "Verify 10 diseases, start disease tasks, write chapter", "note": "Each disease task starts its own 9 aspect tasks"},
  {"name": "Renal system", "kind": "task", "stage": "Organ systems", "role": "Verify 10 diseases, start disease tasks, write chapter", "note": "Each disease task starts its own 9 aspect tasks"},
  {"name": "Cardiovascular system", "kind": "task", "stage": "Organ systems", "role": "Verify 10 diseases, start disease tasks, write chapter", "note": "Each disease task starts its own 9 aspect tasks"},

  {"name": "Huntington disease", "under": "Neurological system", "stage": "Neurological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Amyotrophic lateral sclerosis", "under": "Neurological system", "stage": "Neurological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Dravet syndrome", "under": "Neurological system", "stage": "Neurological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Rett syndrome", "under": "Neurological system", "stage": "Neurological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Neurofibromatosis type 1", "under": "Neurological system", "stage": "Neurological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Tuberous sclerosis complex", "under": "Neurological system", "stage": "Neurological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Sturge-Weber syndrome", "under": "Neurological system", "stage": "Neurological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Alternating hemiplegia of childhood", "under": "Neurological system", "stage": "Neurological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Friedreich ataxia", "under": "Neurological system", "stage": "Neurological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Narcolepsy type 1", "under": "Neurological system", "stage": "Neurological", "role": "9 aspects, article, knowledge graph"},

  {"name": "Duchenne muscular dystrophy", "under": "Neuromuscular system", "stage": "Neuromuscular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Spinal muscular atrophy", "under": "Neuromuscular system", "stage": "Neuromuscular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Charcot-Marie-Tooth disease type 1A", "under": "Neuromuscular system", "stage": "Neuromuscular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Myotonic dystrophy type 1", "under": "Neuromuscular system", "stage": "Neuromuscular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Facioscapulohumeral muscular dystrophy", "under": "Neuromuscular system", "stage": "Neuromuscular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Myasthenia gravis", "under": "Neuromuscular system", "stage": "Neuromuscular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Nemaline myopathy", "under": "Neuromuscular system", "stage": "Neuromuscular", "role": "9 aspects, article, knowledge graph"},
  {"name": "McArdle disease", "under": "Neuromuscular system", "stage": "Neuromuscular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Multifocal motor neuropathy", "under": "Neuromuscular system", "stage": "Neuromuscular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Inclusion body myositis", "under": "Neuromuscular system", "stage": "Neuromuscular", "role": "9 aspects, article, knowledge graph"},

  {"name": "Phenylketonuria", "under": "Metabolic system", "stage": "Metabolic", "role": "9 aspects, article, knowledge graph"},
  {"name": "Wilson disease", "under": "Metabolic system", "stage": "Metabolic", "role": "9 aspects, article, knowledge graph"},
  {"name": "Tyrosinemia type 1", "under": "Metabolic system", "stage": "Metabolic", "role": "9 aspects, article, knowledge graph"},
  {"name": "Maple syrup urine disease", "under": "Metabolic system", "stage": "Metabolic", "role": "9 aspects, article, knowledge graph"},
  {"name": "Ornithine transcarbamylase deficiency", "under": "Metabolic system", "stage": "Metabolic", "role": "9 aspects, article, knowledge graph"},
  {"name": "Glycogen storage disease type Ia", "under": "Metabolic system", "stage": "Metabolic", "role": "9 aspects, article, knowledge graph"},
  {"name": "Methylmalonic acidemia", "under": "Metabolic system", "stage": "Metabolic", "role": "9 aspects, article, knowledge graph"},
  {"name": "Classical homocystinuria", "under": "Metabolic system", "stage": "Metabolic", "role": "9 aspects, article, knowledge graph"},
  {"name": "X-linked adrenoleukodystrophy", "under": "Metabolic system", "stage": "Metabolic", "role": "9 aspects, article, knowledge graph"},
  {"name": "Glutaric aciduria type 1", "under": "Metabolic system", "stage": "Metabolic", "role": "9 aspects, article, knowledge graph"},

  {"name": "Gaucher disease type 1", "under": "Lysosomal system", "stage": "Lysosomal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Fabry disease", "under": "Lysosomal system", "stage": "Lysosomal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Pompe disease", "under": "Lysosomal system", "stage": "Lysosomal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Mucopolysaccharidosis I", "under": "Lysosomal system", "stage": "Lysosomal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Mucopolysaccharidosis II", "under": "Lysosomal system", "stage": "Lysosomal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Sanfilippo syndrome type A", "under": "Lysosomal system", "stage": "Lysosomal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Niemann-Pick disease type C", "under": "Lysosomal system", "stage": "Lysosomal", "role": "9 aspects, article, knowledge graph"},
  {"name": "CLN2 disease", "under": "Lysosomal system", "stage": "Lysosomal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Tay-Sachs disease", "under": "Lysosomal system", "stage": "Lysosomal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Nephropathic cystinosis", "under": "Lysosomal system", "stage": "Lysosomal", "role": "9 aspects, article, knowledge graph"},

  {"name": "MELAS", "under": "Mitochondrial system", "stage": "Mitochondrial", "role": "9 aspects, article, knowledge graph"},
  {"name": "MERRF", "under": "Mitochondrial system", "stage": "Mitochondrial", "role": "9 aspects, article, knowledge graph"},
  {"name": "Leber hereditary optic neuropathy", "under": "Mitochondrial system", "stage": "Mitochondrial", "role": "9 aspects, article, knowledge graph"},
  {"name": "Leigh syndrome", "under": "Mitochondrial system", "stage": "Mitochondrial", "role": "9 aspects, article, knowledge graph"},
  {"name": "Kearns-Sayre syndrome", "under": "Mitochondrial system", "stage": "Mitochondrial", "role": "9 aspects, article, knowledge graph"},
  {"name": "NARP syndrome", "under": "Mitochondrial system", "stage": "Mitochondrial", "role": "9 aspects, article, knowledge graph"},
  {"name": "MNGIE", "under": "Mitochondrial system", "stage": "Mitochondrial", "role": "9 aspects, article, knowledge graph"},
  {"name": "Alpers-Huttenlocher syndrome", "under": "Mitochondrial system", "stage": "Mitochondrial", "role": "9 aspects, article, knowledge graph"},
  {"name": "TK2 mitochondrial DNA depletion syndrome", "under": "Mitochondrial system", "stage": "Mitochondrial", "role": "9 aspects, article, knowledge graph"},
  {"name": "Barth syndrome", "under": "Mitochondrial system", "stage": "Mitochondrial", "role": "9 aspects, article, knowledge graph"},

  {"name": "Sickle cell disease", "under": "Haematological system", "stage": "Haematological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Beta-thalassemia major", "under": "Haematological system", "stage": "Haematological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Hemophilia A", "under": "Haematological system", "stage": "Haematological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Hemophilia B", "under": "Haematological system", "stage": "Haematological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Paroxysmal nocturnal hemoglobinuria", "under": "Haematological system", "stage": "Haematological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Diamond-Blackfan anemia", "under": "Haematological system", "stage": "Haematological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Glanzmann thrombasthenia", "under": "Haematological system", "stage": "Haematological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Congenital thrombotic thrombocytopenic purpura", "under": "Haematological system", "stage": "Haematological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Pyruvate kinase deficiency", "under": "Haematological system", "stage": "Haematological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Congenital amegakaryocytic thrombocytopenia", "under": "Haematological system", "stage": "Haematological", "role": "9 aspects, article, knowledge graph"},

  {"name": "Common variable immunodeficiency", "under": "Immunological system", "stage": "Immunological", "role": "9 aspects, article, knowledge graph"},
  {"name": "X-linked agammaglobulinemia", "under": "Immunological system", "stage": "Immunological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Wiskott-Aldrich syndrome", "under": "Immunological system", "stage": "Immunological", "role": "9 aspects, article, knowledge graph"},
  {"name": "X-linked severe combined immunodeficiency", "under": "Immunological system", "stage": "Immunological", "role": "9 aspects, article, knowledge graph"},
  {"name": "22q11.2 deletion syndrome", "under": "Immunological system", "stage": "Immunological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Chronic granulomatous disease", "under": "Immunological system", "stage": "Immunological", "role": "9 aspects, article, knowledge graph"},
  {"name": "CD40 ligand deficiency", "under": "Immunological system", "stage": "Immunological", "role": "9 aspects, article, knowledge graph"},
  {"name": "IPEX syndrome", "under": "Immunological system", "stage": "Immunological", "role": "9 aspects, article, knowledge graph"},
  {"name": "Autoimmune lymphoproliferative syndrome", "under": "Immunological system", "stage": "Immunological", "role": "9 aspects, article, knowledge graph"},
  {"name": "APECED", "under": "Immunological system", "stage": "Immunological", "role": "9 aspects, article, knowledge graph"},

  {"name": "Achondroplasia", "under": "Skeletal system", "stage": "Skeletal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Osteogenesis imperfecta", "under": "Skeletal system", "stage": "Skeletal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Autosomal recessive osteopetrosis", "under": "Skeletal system", "stage": "Skeletal", "role": "9 aspects, article, knowledge graph"},
  {"name": "McCune-Albright syndrome", "under": "Skeletal system", "stage": "Skeletal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Cleidocranial dysplasia", "under": "Skeletal system", "stage": "Skeletal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Hypophosphatasia", "under": "Skeletal system", "stage": "Skeletal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Hereditary multiple osteochondromas", "under": "Skeletal system", "stage": "Skeletal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Spondyloepiphyseal dysplasia congenita", "under": "Skeletal system", "stage": "Skeletal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Diastrophic dysplasia", "under": "Skeletal system", "stage": "Skeletal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Marfan syndrome", "under": "Skeletal system", "stage": "Skeletal", "role": "9 aspects, article, knowledge graph"},

  {"name": "Alport syndrome", "under": "Renal system", "stage": "Renal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Nephronophthisis", "under": "Renal system", "stage": "Renal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Dent disease", "under": "Renal system", "stage": "Renal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Bartter syndrome", "under": "Renal system", "stage": "Renal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Gitelman syndrome", "under": "Renal system", "stage": "Renal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Atypical hemolytic uremic syndrome", "under": "Renal system", "stage": "Renal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Congenital nephrotic syndrome Finnish type", "under": "Renal system", "stage": "Renal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Primary hyperoxaluria type 1", "under": "Renal system", "stage": "Renal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Cystinuria", "under": "Renal system", "stage": "Renal", "role": "9 aspects, article, knowledge graph"},
  {"name": "Autosomal recessive polycystic kidney disease", "under": "Renal system", "stage": "Renal", "role": "9 aspects, article, knowledge graph"},

  {"name": "Pulmonary arterial hypertension", "under": "Cardiovascular system", "stage": "Cardiovascular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Vascular Ehlers-Danlos syndrome", "under": "Cardiovascular system", "stage": "Cardiovascular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Loeys-Dietz syndrome", "under": "Cardiovascular system", "stage": "Cardiovascular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Brugada syndrome", "under": "Cardiovascular system", "stage": "Cardiovascular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Catecholaminergic polymorphic ventricular tachycardia", "under": "Cardiovascular system", "stage": "Cardiovascular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Romano-Ward syndrome", "under": "Cardiovascular system", "stage": "Cardiovascular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Arrhythmogenic cardiomyopathy", "under": "Cardiovascular system", "stage": "Cardiovascular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Williams-Beuren syndrome", "under": "Cardiovascular system", "stage": "Cardiovascular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Hypoplastic left heart syndrome", "under": "Cardiovascular system", "stage": "Cardiovascular", "role": "9 aspects, article, knowledge graph"},
  {"name": "Left ventricular noncompaction", "under": "Cardiovascular system", "stage": "Cardiovascular", "role": "9 aspects, article, knowledge graph"}
]}
```
