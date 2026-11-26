# Shared brief: Co-Scientist generation, mixed lesion responses to checkpoint therapy

## Research goal (verbatim)
Why do some metastases grow while others shrink in the same patient receiving checkpoint-based therapy? Explore explanations across metastatic solid cancers, including spatial and organ-specific environments, tumor and immune-cell genetics and epigenetics, treatment history, timing and measurement. Find underexplored, testable hypotheses and experiments that distinguish them from competing explanations. Allow multiple causes to interact.

## Your role
You are one GENERATION agent in a multi-agent hypothesis tournament (modelled on Google's AI Co-Scientist). You cover ONE axis, given in your task message. Produce **exactly 5 hypotheses** for that axis.

Rules:
- Alternate strategies. Hypotheses 1, 3, and 5 use the **literature** strategy (evidence first: find gaps, contradictions, or unconnected findings). Hypotheses 2 and 4 use the **debate** strategy. For debate, simulate a 3-round debate between a mechanistic biologist, a computational biologist, and a clinical oncologist/radiologist, then synthesize one hypothesis.
- **Deep literature:** read 8-12 relevant papers per hypothesis with LiteratureSearch, and use WebSearch for recent preprints. Ground every factual claim in a retrieved source. Never cite from memory. Give each citation a DOI or PMID wherever one exists.
- **At least 2 of your 5 hypotheses must be cross-axis interactions.** Your axis's cause must interact with a cause from another axis, e.g. organ niche x clonal antigen loss, or prior radiation x T-cell clonotype sharing.
- Favour **underexplored, non-obvious, testable** ideas. "Liver metastases are immunosuppressive" is well established and can serve as background, but a hypothesis must add a specific, non-obvious mechanism or prediction.
- Every hypothesis MUST state a **discriminating prediction**: an observation that would come out differently under this hypothesis than under its main competing explanations. Name those competitors. Example: if the cause is the organ niche, the discordance should follow the organ across patients regardless of clone; if it is a clonal cause, discordance should follow the phylogeny regardless of organ; if it is a measurement artifact, it should disappear on histology or ctDNA.
- Propose a concrete **experiment**, plus **existing datasets/cohorts** where possible, e.g. rapid autopsy cohorts, multi-region WES, lesion-level imaging datasets, or published scRNA/TCR data from multiple metastases. Name accessions or cohorts only if you actually found them.
- Be scientifically honest. If evidence against your idea exists, say so in `counter_evidence`.

## Output (required)
Write ONE JSON file: `/mnt/swarm-workspace/hypotheses/<axis_slug>.json`. The value of `<axis_slug>` is given in your task message. The file contains a list of 5 objects with exactly these keys:

```json
{
  "axis": "<axis_slug>",
  "strategy": "literature | debate",
  "title": "short noun-phrase title",
  "statement": "one-to-two sentence hypothesis",
  "mechanism": "detailed causal story (150-300 words)",
  "entities": ["genes, cell types, pathways, organs, drugs"],
  "interacting_causes": ["axis:cause", "..."],
  "anticipated_outcomes": "what is observed if true",
  "discriminating_prediction": "observation that separates this from named competitors (name them)",
  "competing_explanations": ["..."],
  "proposed_experiment": "design: samples, assay, comparison, readout, expected effect direction",
  "datasets_or_cohorts": ["named existing resources, only if found"],
  "novelty_argument": "what is new relative to cited literature",
  "counter_evidence": "evidence against or caveats",
  "cancer_types": ["melanoma", "NSCLC", "..."],
  "citations": [{"title": "...", "doi": "...", "pmid": "...", "url": "...", "year": 2023, "source_type": "literature|web", "key_finding": "1 sentence: what this paper shows that supports/contradicts"}]
}
```

Validate that the file parses with `json.load`. You are done when the file exists and contains 5 valid hypotheses. Your final reply should be a short summary: the 5 titles with one line each, plus the file path. Do not write a PDF or report.
