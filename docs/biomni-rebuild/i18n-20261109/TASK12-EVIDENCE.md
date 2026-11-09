# task-12 evidence: bilingual docs (51) + blog (26)

Verified in an isolated worktree from the task-12 commits, so task-11 WIP in the
main strict worktree did not contaminate the build (Lead instruction).

| Item | Value |
| --- | --- |
| Verify worktree | `E:/BioGenius-task12-verify-20261109` (branch `verify/task12-20261109`) |
| HEAD built | **`e7e19693`** (task-12 commits `62a8fda5` + `7a6e7f17` + build-input tracking `e7e19693`) |
| Strict branch tip (task-12 code) | `e7e19693` on `feat/biomni-a1-strict-20261105` |
| `npx tsc --noEmit` | exit 0 |
| `npx next build --webpack` (no guard) | exit 0 |
| **BUILD_ID** | **`Cj2xWJ3o2YDFJAs20IWTr`** |
| Server | `next start` 127.0.0.1:43130 (fixture DB env; docs/blog need no auth) |

## Commits

- `62a8fda5` feat(i18n): locale-cookie docs + bilingual blog metadata and fallback
- `7a6e7f17` feat(i18n): docs zh fallback markers + tested blog zh metadata shape
- `e7e19693` fix(build): track AppFrame surface and i18n English literal table
  (two imported files were untracked on the branch: `atlas/AppFrame.tsx`,
  `src/lib/i18n/text-en.ts` — without them a clean checkout could not build)

## Docs (51 pages)

- `src/app/docs/[[...slug]]/page.tsx` now reads the settings cookie via
  `readLocale()` (cookie `bioagent.locale`); no stub `readUiLang()="en"`, metadata
  uses the request locale, and `CopyPageButton` is localized (复制本页/已复制).
- Manifest titles/sections/summaries are already bilingual; `DocsShell` nav/toc
  copy renders in the chosen locale and carries `data-ui-lang`.
- Body source: `docs/biomni-rebuild/phylo-lab-docs[-zh]/<slug>.md`. All 51 zh
  files exist but are still English copies (verified: no CJK). Each zh body now
  starts with the explicit marker `> 本页中文译文暂未完成，以下为英文原文。`;
  `src/lib/docs/content.ts` strips the marker, sets `fallback: true`, and the page
  renders the notice "本页暂无中文译文，以下为英文原文。" above the English body.
  This is an explicit fallback, not a fake translation.
- HTTP matrix: **102/102** page renders (51 slugs × zh/en) passed — status 200,
  correct `<html lang>`, localized manifest title, zh page contains CJK, and
  zh/en HTML differ. 51/51 zh pages show the fallback notice.

## Blog (26 posts)

- `src/lib/blog-posts.ts` keeps the canonical English `title/date/readTime`
  strings and adds `titleZh/summaryZh/dateZh/readTimeZh` for all **26/26** posts
  (reviewed Chinese titles + summaries).
- `src/app/blog/page.tsx` and `src/app/blog/[slug]/page.tsx` read the cookie
  via `readLocale()`; nav/list/detail copy, titles, summaries, dates and read
  times are localized. English originals are never removed.
- Body translation path: `docs/biomni-rebuild/blog-translations/zh/<slug>.html`
  (documented in that directory's README). No zh body translations are available
  yet (**0/26**), so every zh detail page renders the explicit notice
  `data-testid="blog-translation-notice"`: "本文暂无中文译文，以下为英文原文；
  未做机器翻译或伪翻译。" The English archive under `blog-archive/` is unchanged.
- HTTP matrix: **52/52** detail renders (26 × zh/en) + list both locales passed —
  localized titles, zh CJK, 26/26 zh notices, en pages contain no notice.

## Automated test evidence

- `tests/i18n-catalog.test.ts` (api-contracts contract, d17a5792): **16/16 pass**
  (docs 51 bilingual entries / zh fallback gate / locale read; blog 26 zh
  titles+summaries / fallback path / locale read).
- `tests/i18n-ssr.test.ts` docs+blog groups with `I18N_FULL=1`: **semantic
  assertions pass** (localized titles, zh bodies CJK, differing zh/en, notices),
  but the suite reports 3 failing tests only because it does a raw
  `html.includes(title)` check: titles containing `&` are HTML-escaped by React.
  Affected: docs `features/projects-and-drive` (Projects & Drive),
  `features/models-and-compute` (Models & Compute), `features/memory`
  (Personalization & Memory); blog `zs-partnership` (R&D),
  `company-fundraising-announcement` (&). The task-13 tests need an entity
  decode (`&amp;` → `&`) before asserting — tracked as a test-harness gap, not an
  app defect. The entity-aware verifier used for the counts above passes 0
  failures.

## Evidence files (this directory)

- `evidence/docs-index-zh.png`, `docs-index-en.png`,
  `docs-introduction-zh.png`, `docs-introduction-en.png`
- `evidence/blog-index-zh.png`, `blog-index-en.png`,
  `blog-detail-zh.png` (shows title/summary/date in zh + explicit notice),
  `blog-detail-en.png`
- `evidence/i18n-http-verify.json` (102 docs + 52 blog renders, 0 failures)
- `evidence/i18n-screens-metrics.json` (html lang / titles / notice / CJK per shot)
- `evidence/task13-ssr-test.log` (the entity-escaping failures above)

## Remaining gaps

1. **Docs zh bodies are not translated yet** (51/51). They render the English
   original under an explicit "中文译文暂未完成" notice; proper translation is a
   content task, not faked here.
2. **Blog zh bodies 0/26.** Explicit English-original notice on every zh detail
   page; translation drop-in path documented.
3. **task-13 SSR suite entity-escaping**: needs `&amp;` decoding for 5 titles
   (see above); all other assertions pass.
4. Combined final build with task-11 still pending (ui-w0 freeze); this evidence
   is from an isolated worktree at `e7e19693`, BUILD_ID
   `Cj2xWJ3o2YDFJAs20IWTr`, and no deploy was performed.
