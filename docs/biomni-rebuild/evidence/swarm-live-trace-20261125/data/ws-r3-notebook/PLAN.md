# Co-Scientist tournament: why metastases respond differently within one patient on checkpoint therapy

## Summary
I'll run the attached Co-Scientist workflow at the settings you chose: **Comprehensive breadth (20+ hypotheses), Deep literature (8-12 papers per hypothesis), Exhaustive tournament (~100-150 Elo matches), Iterative evolution (2-3 rounds), and Light database mode** (ClinicalTrials.gov only). The question covers mixed or dissociated response, meaning some lesions shrink while others grow in the same patient, across metastatic solid tumors treated with checkpoint-based therapy.

The goal is mechanistic, testable hypotheses, especially underexplored ones and ones where several causes interact. Every hypothesis must state a **discriminating prediction**: an observation that separates it from the competing explanations. Examples:
- An organ-niche effect should follow the organ, across patients and across clones.
- A clonal or genetic effect should follow lesion phylogeny, regardless of organ.
- A measurement or timing artifact should disappear with histology, ctDNA, or later imaging.

A run this large would overload a single task's context, so I'll split hypothesis generation and independent review across child tasks (an agent swarm). I'll do the dedup, tournament, evolution, meta-review, and reporting myself.

## Steps
1. **Set up the session.** Initialize the Co-Scientist state with scale `large`, drug-discovery mode in Light configuration, and dedup threshold 0.85, falling back to TF-IDF if sentence-transformers won't install. Record your settings in the audit trail. Define a shared hypothesis JSON schema with these fields: title, statement, mechanism, entities, anticipated outcomes, novelty argument, citations with DOI/PMID, **discriminating prediction vs. competitors**, **interacting causes**, and **proposed experiment and dataset**.
2. **Generate hypotheses in parallel with 5 child tasks, one per axis.** Each child produces 5 hypotheses using 8-12 papers each, alternating evidence-first and debate-style generation, and is told to include at least 2 cross-axis interaction hypotheses.
   - **Organ and spatial niche:** liver-driven systemic tolerance, brain, bone, lung, lymph node, and peritoneum; stroma and exclusion; tertiary lymphoid structures; hypoxia and metabolism; organ-specific myeloid cells.
   - **Tumor genetics and epigenetics:** lesion-private antigen-presentation loss (B2M, HLA LOH, JAK1/2), clonal versus subclonal neoantigens, IFN-γ pathway disruption, lineage plasticity, ecDNA, epigenetic silencing of antigen presentation.
   - **Immune-cell genetics and epigenetics:** whether T-cell receptor clonotypes are shared across lesions, epigenetic fixation of T-cell exhaustion, clonal hematopoiesis (CHIP) in myeloid cells, how T cells are primed and travel from draining lymph nodes, resident memory T cells.
   - **Treatment history and systemic factors:** prior radiation or surgery to specific lesions, chemo- or targeted-therapy-selected clones, steroids, abscopal effects, microbiome, dosing timing (chronotherapy), and how many lesions there are relative to available T cells.
   - **Timing, measurement, and lesion kinetics:** pseudoprogression and immune infiltration, RECIST size versus viable tumor, growth rate before treatment, lesion-level ctDNA or PET signals, imaging limits by organ, and hyperprogression.
3. **Deduplicate and load.** Merge the child outputs (about 25 hypotheses), remove near-duplicates, and register citations.
4. **Run independent reflection reviews with 2 reviewer child tasks.** Each reviewer covers the axes it did not generate and searches for contradicting evidence. Each hypothesis is scored 0-1 on novelty, correctness, testability, and feasibility, gets an assumption audit, and gets a verdict.
5. **ClinicalTrials.gov sweep (Light DB).** Find trials or cohorts that use lesion-level response assessment, multi-lesion biopsies, rapid autopsy, or ctDNA in mixed responders. These can serve as validation resources for the experiments.
6. **Checkpoint 1.** I'll show you the reviewed hypotheses so you can pin, reject, or steer them before ranking.
7. **Tournament.** Run about 100-150 pairwise Elo matches with 3-bucket pair selection and at least 6 matches per hypothesis. Each match gets a written rationale on novelty, correctness, testability, and impact. I'll stop early if the top-k ranking stabilizes.
8. **Evolution, 2-3 rounds.** Each round uses four operations:
   - **Combine:** merge the most distant top hypotheses into multi-cause interaction models.
   - **Simplify:** strip the leader down to its core claim.
   - **Out-of-box:** reframe the top hypotheses from a different angle.
   - **Feasibility:** add a concrete experiment and a public dataset to the leader.

   The new variants are reviewed and enter the tournament. A meta-review after each round steers the next one.
9. **Checkpoint 2.** I'll show you the updated leaderboard, and you choose whether to finish or run one more round.
10. **Write the final report.** It will include a narrative overview, the leaderboard, hypothesis details, and a **discriminating-experiment matrix** that maps hypotheses to the predictions each experiment would confirm or refute.

## Deliverables
- `co_scientist_report_<id>.pdf`, the primary deliverable, in Biomni styling. It includes Methods, a References section, and these figures:
  - Elo leaderboard
  - Score radar
  - Elo by mechanism category (bar chart)
  - Pipeline diagram
  - Score heatmap
- `co_scientist_report_<id>.md`, the same report in markdown.
- `discriminating_experiments_matrix.csv`, mapping hypotheses to experiments and the expected readouts.
- `hypotheses_ranked.csv`, with the final Elo ratings, scores, verdicts, and parent lineage.
- Swarm files: each axis's raw hypotheses and reviews, organized by axis.

## Assumptions
- "Checkpoint-based therapy" includes anti-PD-1/PD-L1 and anti-CTLA-4, used alone or in combination with chemo, targeted therapy, or radiation. Most of the evidence will come from melanoma, NSCLC, RCC, urothelial, HCC, and MSI-high cancers.
- All evidence comes from literature and web sources, plus ClinicalTrials.gov. I will not reanalyze any datasets in this run. Public datasets will only be named as resources for the proposed experiments.
- I will judge every tournament match and run evolution, so the rankings are **not independent expert judgments**. Elo reflects how well each hypothesis was argued, not whether it is true. Independent reviewer tasks reduce, but do not remove, this bias.
- Citations come only from papers retrieved in this session.

## Compute
- No heavy computation. The work is mostly literature search and reasoning, run on the default machine plus 7 child tasks: 5 generators and 2 reviewers.
- Estimated runtime is 3-5 hours, plus time waiting at the two checkpoints. State is checkpointed to the shared workspace after each phase and every 10 matches.

```swarm
{"tasks": [
  {"name": "Setup", "kind": "step", "stage": "Setup", "note": "schema, settings, dedup"},
  {"name": "Organ niche", "stage": "Generation", "role": "Spatial/organ-niche hypotheses", "builds_on": ["Setup"]},
  {"name": "Tumor genetics", "stage": "Generation", "role": "Tumor clonal/epigenetic hypotheses", "builds_on": ["Setup"]},
  {"name": "Immune genetics", "stage": "Generation", "role": "T-cell/myeloid genetic hypotheses", "builds_on": ["Setup"]},
  {"name": "Treatment history", "stage": "Generation", "role": "Prior therapy/systemic hypotheses", "builds_on": ["Setup"]},
  {"name": "Timing measurement", "stage": "Generation", "role": "Kinetics/artifact hypotheses", "builds_on": ["Setup"]},
  {"name": "Merge", "kind": "step", "stage": "Merge", "note": "dedup, load state", "builds_on": ["Organ niche", "Tumor genetics", "Immune genetics", "Treatment history", "Timing measurement"]},
  {"name": "Reviewer A", "stage": "Reflection", "role": "Critique half the hypotheses", "builds_on": ["Merge"]},
  {"name": "Reviewer B", "stage": "Reflection", "role": "Critique other half", "builds_on": ["Merge"]},
  {"name": "Tournament", "kind": "step", "stage": "Ranking", "note": "100-150 Elo matches", "builds_on": ["Reviewer A", "Reviewer B"]},
  {"name": "Evolve", "kind": "step", "stage": "Evolution", "note": "combine/simplify/out-of-box", "builds_on": ["Tournament"]},
  {"name": "More rounds?", "kind": "decision", "builds_on": ["Evolve"], "next": [{"name": "Tournament", "when": "rounds remain"}, {"name": "Report", "when": "2-3 rounds done"}]},
  {"name": "Report", "kind": "step", "stage": "Report"}
]}
```
