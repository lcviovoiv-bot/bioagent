# Rare Disease Atlas — Swarm Conventions (READ FIRST)

You are part of a three-level agent swarm building a Rare Disease Atlas covering 100 Orphanet-listed rare diseases (prevalence < 1/2,000), 10 per organ system across 10 systems. Levels: main task → 10 organ-system tasks → 100 disease tasks → 900 aspect agents (9 per disease, one agent per aspect, started in parallel).

## Output layout (use exactly these paths)

```
/mnt/swarm-workspace/
  CONVENTIONS.md                                  <- this file
  chapters/<system>.md                            <- written by each system task
  genes/<disease-slug>.json                       <- gene index, written by each disease task
  diseases/<system>/<disease-slug>/
      sections/genetics.md                        <- 9 aspect files, one per aspect agent
      sections/epidemiology.md
      sections/clinical-features.md
      sections/diagnosis.md
      sections/approved-therapies.md
      sections/clinical-trials.md
      sections/natural-history.md
      sections/models.md
      sections/organisations.md
      article.md                                  <- written by the disease task
      facts.json                                  <- written by the disease task
      kg.json                                     <- triplet knowledge graph
      kg.html                                     <- interactive visualization
```

`<system>` is one of: neurological, neuromuscular, metabolic, lysosomal, mitochondrial, haematological, immunological, skeletal, renal, cardiovascular. `<disease-slug>` is the kebab-case disease name (e.g. `huntington-disease`).

## Citation rules (strict)

- Cite every factual claim with a source you actually consulted during research: PubMed ID (PMID), ClinicalTrials.gov NCT ID, Orphanet URL, GeneReviews/OMIM ID, or the exact page URL.
- Never invent, guess, or "reconstruct" identifiers. If you cannot verify a fact, write `Not verified` instead of guessing.
- Each section ends with a `## Sources` list of the identifiers/URLs actually used.

## The 9 aspects (written as 9 section files; researched by 3 parallel aspect agents per disease)

**Platform cap note:** a task tree holds at most 500 child tasks, so each disease task starts **3 aspect agents in parallel**, not 9. Each agent covers a group of aspects but still writes **one separate section file per aspect** (all 9 files must exist). Groups:

- **Agent "genetics-epidemiology"** → writes `genetics.md`, `epidemiology.md`
- **Agent "clinical-diagnosis"** → writes `clinical-features.md`, `diagnosis.md`, `natural-history.md`
- **Agent "therapies-resources"** → writes `approved-therapies.md`, `clinical-trials.md`, `models.md`, `organisations.md`

Aspect-agent `task_name` = "<short disease name> <group>" (e.g. "Huntington genetics-epidemiology"). **CAP STATUS (final):** the 500-child-task cap counts all tasks ever created in the tree — completed tasks do not free slots, and no new starts will succeed. Do NOT attempt any further child-task starts. **Fallback (authorized):** research and write any missing section files yourself, following the same aspect definitions and citation rules exactly, then continue with the normal pipeline (article, facts.json, kg.json, kg.html). Deliverables never wait on the cap.

1. **genetics** — causal gene(s) (official HGNC symbols), variant types, inheritance pattern, genotype–phenotype notes. This section's gene/inheritance output is the shared reference for all other sections.
2. **epidemiology** — prevalence/incidence (with the <1/2,000 Orphanet figure), founder populations, birth incidence.
3. **clinical-features** — cardinal features, organ involvement, age of onset.
4. **diagnosis** — diagnostic tests, biomarkers, imaging, genetic testing, differential diagnosis, newborn screening status.
5. **approved-therapies** — regulatory-approved disease-specific therapies (including enzyme/gene therapies), with approval region and year. Supportive care noted separately. This is the basis of the "approved therapy yes/no" column.
6. **clinical-trials** — active interventional trials (recruiting / not yet recruiting / active) from ClinicalTrials.gov, with NCT IDs and a count. "Active" excludes completed/withdrawn studies.
7. **natural-history** — untreated course, prognosis, life expectancy, main causes of morbidity/mortality.
8. **models** — animal and cell models (mouse, zebrafish, iPSC, organoid...), with citations.
9. **organisations** — patient organisations, registries, and advocacy groups with URLs.

Each aspect file: 150–300 words, a short header stating the disease and aspect, then the content, then `## Sources`.

## Disease-task instructions (follow in order)

1. Set `slug` and `system` from your brief. Create your output folder.
2. Start **3 aspect agents in parallel** with `manage_biomnis("start_child_task", ...)` using the groups defined above (genetics-epidemiology / clinical-diagnosis / therapies-resources). Each aspect brief must state: the disease name and organ system, the group's aspects, the exact output paths `sections/<aspect>.md` (one file per aspect), and the citation rules above. Tell aspect agents to research with web/literature retrieval (Orphanet, PubMed, ClinicalTrials.gov, GeneReviews, OMIM, patient-org sites) and to write every section file before returning.
3. When the genetics-epidemiology agent returns, `chat_send` its causal gene(s) + inheritance to the other 2 aspect agents so every section uses identical gene names and inheritance labels.
4. When all 9 sections exist: **cross-check** approved therapies vs trials — a drug approved for the disease must not appear in the article as "only in trials", and an investigational trial drug must not be called approved. Fix inconsistencies with the responsible aspect agent via `chat_send`.
5. **Cross-disease links**: write `genes/<slug>.json` = `{"disease": ..., "system": ..., "genes": [...], "pathways": [...]}`. Then scan the other files in `genes/` for diseases sharing a gene or pathway (including across organ systems). List each shared-gene disease under a `## Related diseases` note in your article (one line each: disease, system, shared gene/pathway). If you find none, omit the section.
6. **Review loop**: read all 9 sections. For any section with missing or conflicting facts, `chat_send` that aspect agent exactly what to fix and wait for the revised file. Do not write the article until conflicts are resolved.
7. Write `article.md` from the 9 sections: title, one-paragraph summary, then the 9 sections as subsections (use the aspect names as headers), then Related diseases if any. Keep the citations.
8. Write `facts.json`:
   `{"disease": ..., "system": ..., "genes": [...], "inheritance": ..., "approved_therapy": true/false, "approved_therapy_names": [...], "open_trials_count": N, "orphanet_url": ..., "sources": [...]}`
9. Extract the **triplet knowledge graph** from the article's verified facts: 20–60 triples `{"subject", "predicate", "object", "source"}` over biomedical concepts (gene, protein, pathway, symptom, drug, trial, organisation, model organism). Node types must be labeled. Save `kg.json`.
10. Render `kg.html`: a self-contained interactive visualization (all CSS/JS inline; no external file loads). Requirements: force-directed or layered layout, pan and zoom, node colors by type, hover shows labels, click highlights the node's neighbors and dims the rest, a type legend, and edge labels for predicates. Vanilla SVG/canvas JS or an inlined library are both fine. It must render offline.

## System-task instructions

1. Verify each of your 10 diseases is Orphanet-listed with prevalence < 1/2,000. If one fails verification, say so in your result and continue with the rest; do not silently substitute.
2. Start one disease task per disease with `manage_biomnis("start_child_task", ...)`. `task_name` must be exactly the disease name as given to you (it anchors the swarm graph). `role` = "9 aspects, article, knowledge graph". The brief must state: disease name, organ system, slug, and "Read /mnt/swarm-workspace/CONVENTIONS.md first and follow the Disease-task instructions exactly."
3. Monitor your disease tasks (watch/list). Do not poll with sleep loops; end your turn when waiting.
4. When all 10 finish: read their `facts.json`/`genes/*.json`, detect genes or pathways shared among your diseases, and `chat_send` each affected disease task so both articles cross-link.
5. Write `chapters/<system>.md`: a short intro, a one-line summary per disease, and the comparison table with columns: Disease | Causal gene(s) | Inheritance | Approved therapy (yes/no) | Open trials (n).
6. Return a summary: diseases completed, verification failures, shared-gene links, chapter path. If you cannot start child tasks, report that immediately in your result.
