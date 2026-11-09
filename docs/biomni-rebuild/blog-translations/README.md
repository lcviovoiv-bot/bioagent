# Blog body translations (zh)

Canonical blog metadata (title, summary, date, read time) lives in
`src/lib/blog-posts.ts` and ships a reviewed Chinese version for all 26 posts.

Full article bodies are **not** machine-translated. The blog detail page serves
a Chinese body only when a real translation file exists here. Otherwise it
renders the English original with an explicit `blog-translation-notice`
("本文暂无中文译文，以下为英文原文；未做机译或伪翻译。") — no fake translation.

## File convention

- Path: `docs/biomni-rebuild/blog-translations/zh/<slug>.html`
- `<slug>` is the post slug from `src/lib/blog-posts.ts`.
- Content: a complete `<article>…</article>` block (the same shape as the
  English archive under `../blog-archive/`). If no `<article>` wrapper is
  present the whole file is treated as the article body.
- The page strips `class`/`style`, drops the first `<h1>` (the localized title
  from the metadata is rendered separately) and applies the BioAgent rebrand.

## Coverage (2026-11-09)

| Item | Count |
| --- | ---: |
| Posts with zh title + summary | 26 / 26 |
| Posts with zh body translation file | 26 / 26 |
| Posts showing the explicit English-original notice in zh | 0 / 26 |

Translated bodies: batch 1 `biomni-everywhere`, `bayer-partnership`,
`zs-partnership`, `academic-lab-program`, `ono-partnership`, `chugai-partnership`;
batch 2 `biohub-partnership`, `biomni-lab-api`,
`biomni-lab-x-genecards-grounded-biomedical-agentic-queries-powered-by-comprehensive-integrated-biomedical-knowledge-base`.
batch 3 `boltz-partnership`, `bionemo`; batch 4 `biomni-tuso`; batch 5 `pipelines`,
`drugdiscoverybench`; batch 6 `company-fundraising-announcement`,
`cross-species-validation`; batch 7 `the-integrated-biology-environment-a-new-way-biologists-work`
and `vision` (the two archive captures are byte-identical, so they share one body); batch 8
`ai-agents-build-ai-biology-models`, `scaling-agentic-clinical`; batch 9
`agent-managed-sandboxes-for-scientific-workloads`, `target-atlas-mjff`; batch 10
`ginkgo-...` (long slug), `how-the-biomni-agent-uses-high-performance-computing-for-biology`;
batch 11 `evaluating-ai-agents-in-biology`,
`turning-uk-biobank-500000-person-cohort-into-therapeutic-hypotheses-with-an-ai-agent'.
**All 26 posts now serve a Chinese body**, so the English-original notice no longer
appears on any zh blog detail page.
Each file keeps the English archive's `<article>` structure, image `src`s and
link `href`s; only the prose is Chinese. Brand names, person names, product
names and URLs stay in Latin script, which is expected.

Adding a translation is a content drop-in: create `zh/<slug>.html`, rebuild,
and the zh detail page uses it (the notice disappears for that post).
