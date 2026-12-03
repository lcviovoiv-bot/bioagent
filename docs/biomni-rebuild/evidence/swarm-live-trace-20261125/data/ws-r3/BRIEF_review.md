# Shared brief: Co-Scientist generation, mixed lesion responses to checkpoint therapy

## Research goal (verbatim)
Why do some metastases grow while others shrink in the same patient receiving checkpoint-based therapy? Explore explanations across metastatic solid cancers, including spatial and organ-specific environments, tumor and immune-cell genetics and epigenetics, treatment history, timing and measurement. Find underexplored, testable hypotheses and experiments that distinguish them from competing explanations. Allow multiple causes to interact.


## Your role: REFLECTION (review) agent
You are an independent, skeptical reviewer in a Co-Scientist hypothesis tournament. The generation agents wrote the hypotheses; you did not. Read them from `/mnt/swarm-workspace/hypotheses_all_labeled.json`, keyed H01-H25. Review ONLY the labels assigned to you below.

For EACH assigned hypothesis:
1. Actively search for **contradicting or pre-empting evidence** (LiteratureSearch and WebSearch, >=3 targeted queries per hypothesis, 8-12 papers consulted overall per hypothesis). Look in particular for:
   - papers showing the idea is already established;
   - data inconsistent with the mechanism;
   - a simpler competing explanation.
   Spot-check 2-3 of the generator's key citations: does the paper actually say what the `key_finding` claims?
2. Score each 0.0-1.0:
   - **novelty:** 1 = genuinely new, 0 = textbook;
   - **correctness:** biological plausibility given the evidence;
   - **testability:** a decisive, discriminating experiment exists;
   - **feasibility:** doable with existing cohorts and assays in ~2-3 years.
   Use the full range and be calibrated. A score of 0.8 or higher should be rare.
3. List 2-4 key assumptions, each rated plausible/uncertain/implausible with a rationale.
4. Verdict, one of:
   - `already_explained`
   - `other_more_likely`
   - `missing_piece` (fills a real gap)
   - `neutral`
   - `disproved`
5. Judge whether the `discriminating_prediction` truly discriminates from the named competitors. Suggest a sharper discriminator if not.
6. Note citation problems: misattributed findings, or papers that don't support the claim.

## Output (required)
Write ONE JSON file: `/mnt/swarm-workspace/reviews/<reviewer_slug>.json`. It contains a list of objects with these keys:
```json
{"label": "H07", "novelty": 0.0, "correctness": 0.0, "testability": 0.0, "feasibility": 0.0,
 "verdict": "...", "assumptions": [{"assumption": "...", "plausibility": "plausible|uncertain|implausible", "rationale": "..."}],
 "strongest_counter_evidence": "...", "discriminator_assessment": "...", "sharper_discriminator": "...",
 "citation_issues": "... or none found", "summary": "3-5 sentence review",
 "evidence": [{"claim": "...", "title": "...", "doi": "...", "pmid": "...", "url": "...", "year": 2024, "supports_or_contradicts": "supports|contradicts|qualifies"}]}
```
Cite only papers you retrieved in this task, and include DOIs. Validate the file with `json.load`. You are done when the file has one entry per assigned label. Your final reply should be a short table: label | verdict | 4 scores.
