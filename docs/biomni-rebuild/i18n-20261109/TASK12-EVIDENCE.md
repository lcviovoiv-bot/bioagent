# task-12 evidence: bilingual docs (51) + blog (26)

Combined task-11 + task-12 build (ui-w0 froze task-11 at `5f01157f`; no deploy).
An isolated task-12-only build was done first (`e7e19693`,
BUILD_ID `Cj2xWJ3o2YDFJAs20IWTr`) to unblock evidence without task-11 WIP.

| Item | Value |
| --- | --- |
| Combined worktree | `E:/BioGenius-a1-strict-20261105` |
| **HEAD** | **`5f01157f`** (`feat/biomni-a1-strict-20261105`) |
| `npx tsc --noEmit` | exit 0 |
| `npx next build --webpack` (no guard) | exit 0 |
| **BUILD_ID** | **`ro_IkCNoAn7zzVwO_JLwX`** |
| Live verification server | **http://127.0.0.1:43128** (`next start`, kept running for task-13) |
| Server env | fixture DB `E:/ResDomain/_tmp/ui_diff_20261105/fixture.db` (user `u-ui-diff` / 13900009999 / `uidiff-pass-1`); docs/blog public |

Task-12 commits: `62a8fda5` (locale-cookie docs + bilingual blog metadata/fallback),
`7a6e7f17` (docs zh fallback markers + tested blog zh field shape),
`e7e19693` (track two untracked-but-imported build inputs: `atlas/AppFrame.tsx`,
`src/lib/i18n/text-en.ts`), evidence commit `edeca8a0` + this update.
ui-w0's own task-11 build of the same HEAD: `yOe3aEtTXMbz9T4TRCMCp`.

## Docs (51 pages)

- `src/app/docs/[[...slug]]/page.tsx` reads the settings cookie via `readLocale()`
  (cookie `bioagent.locale`); no stub `readUiLang()="en"`, metadata uses the
  request locale; `CopyPageButton` localized (复制本页/已复制); `DocsShell`
  nav/toc/shell copy localized and carries `data-ui-lang`.
- All 51 manifest pages have en + zh body files under
  `docs/biomni-rebuild/phylo-lab-docs[-zh]`. The 51 zh bodies are still English
  copies (verified: no CJK), so each now starts with the explicit marker
  `> 本页中文译文暂未完成，以下为英文原文。`; `src/lib/docs/content.ts` strips it,
  sets `fallback: true`, and the page renders the notice
  "本页暂无中文译文，以下为英文原文。" above the English body — explicit fallback,
  not a fake translation.
- Combined-tree HTTP matrix: **102/102** renders (51 × zh/en) pass — 200,
  correct `<html lang>` (zh-CN/en), localized manifest title, zh page contains
  CJK, zh/en HTML differ, **51/51** zh pages show the notice.

## Blog (26 posts)

- `src/lib/blog-posts.ts` keeps canonical English `title/date/readTime` strings
  and adds `titleZh/summaryZh/dateZh/readTimeZh` for **26/26** posts (reviewed
  Chinese titles + summaries; English content never deleted).
- List + detail + nav read the cookie via `readLocale()`; titles, summaries,
  dates, read times and page copy are localized.
- Body translation drop-in: `docs/biomni-rebuild/blog-translations/zh/<slug>.html`
  (README documents the format). No zh body translation exists yet (**0/26**), so
  every zh detail page renders `data-testid="blog-translation-notice"`:
  "本文暂无中文译文，以下为英文原文；未做机器翻译或伪翻译。" English archives
  under `blog-archive/` are unchanged.
- Combined-tree HTTP matrix: **52/52** detail renders (26 × zh/en) + list both
  locales pass — localized titles, zh CJK, **26/26** zh notices, no notice in en.

## Test evidence

- api-contracts `tests/i18n-catalog.test.ts` (d17a5792): **16/16 pass** on the
  task-12 tree (docs bilingual entries + zh fallback gate; blog 26 zh
  titles/summaries + fallback path; locale reads).
- api-contracts fixed their SSR harness `containsText` to decode HTML entities
  (`&amp;` etc.) and rebased tests onto `5f01157f`; they are running the full
  T2 SSR matrix + T3 CDP/settings-switch matrix against
  http://127.0.0.1:43128 / BUILD_ID `ro_IkCNoAn7zzVwO_JLwX`.
  (Earlier isolated-build run of the pre-fix suite failed only on 5 titles
  containing "&" — docs Projects & Drive / Models & Compute / Personalization &
  Memory, blog zs-partnership (R&D) and company-fundraising-announcement — a
  harness escaping issue, not an app defect. Log kept as
  `evidence/task13-ssr-test.log` for history.)

## Evidence files

- `evidence/docs-index-zh.png`, `docs-index-en.png`, `docs-introduction-zh.png`,
  `docs-introduction-en.png`
- `evidence/blog-index-zh.png`, `blog-index-en.png`, `blog-detail-zh.png`
  (zh title/summary/date + explicit notice), `blog-detail-en.png`
- `evidence/i18n-http-verify.json` — combined tree: docs 51 (102 renders),
  blog 26 (52 renders), 26 zh notices, 0 failures
- `evidence/i18n-screens-metrics.json` — html lang / titles / notice / CJK per shot
- `evidence/task13-ssr-test.log` — historical pre-fix SSR harness failures

## Remaining gaps (non-blocking, content tasks)

1. **Docs zh bodies 51/51 untranslated** — explicit pending notice + English
   original; real Chinese translation is a content follow-up, not faked.
2. **Blog zh bodies 0/26** — explicit English-original notice on every zh detail
   page; drop-in translation path documented.
3. No deploy: build artifacts + `http://127.0.0.1:43128` are for verification
   only; Lead owns deployment.
