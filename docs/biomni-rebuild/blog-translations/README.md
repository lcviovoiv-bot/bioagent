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
| Posts with zh body translation file | 0 / 26 |
| Posts showing the explicit English-original notice in zh | 26 / 26 |

Adding a translation is a content drop-in: create `zh/<slug>.html`, rebuild,
and the zh detail page uses it (the notice disappears for that post).
