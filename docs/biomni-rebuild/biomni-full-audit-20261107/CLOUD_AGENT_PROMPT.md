# CloudAgent follow-up for PR #488 (app audit)

Target agent (if continuing): `bc-df037641-d4c7-5989-9520-2901242040d6`
Repo: `lcviovoiv-bot/BioGenius`
PR: https://github.com/lcviovoiv-bot/BioGenius/pull/488
Branch (push only, **DO NOT merge to main**): `cursor/biomni-full-audit-20261107-40d6`

## Goal
Add/update documentation-only files under:
`docs/biomni-rebuild/biomni-full-audit-20261107/`

from the uploaded archive `github-app-followup.zip` (or equivalent extracted tree).

## Exact actions
1. Check out branch `cursor/biomni-full-audit-20261107-40d6` (same as PR #488).
2. Unpack/upload so these paths exist/update under `docs/biomni-rebuild/biomni-full-audit-20261107/`:
   - `REPORT.md` (updated: docs + app)
   - `REPORT.json` (updated)
   - `README.md` (updated)
   - `CLOUD_AGENT_PROMPT.md` (this file)
   - entire `app/` subtree: `pages/`, `shots/`, `*.json`, `APP_DIFF.md`, `APP_DIFF.json`, `login.json`, `progress.json`, `summary.json`, probes, etc.
3. Do **not** delete existing docs `pages/`, `diff/`, sitemap/llms/openapi, or `phylo-biomni/`.
4. Do **not** include `app-audit-20261107.zip` or other large duplicate archives.
5. Commit message suggestion: `docs: biomni full-audit 20261107 add app scrape + APP_DIFF`
6. **Push to the same branch**. Open/update PR #488 only.
7. **Do NOT merge to main.** Documentation only. No app code, DNS, deploy, or secrets.

## Stats to mention in PR comment (optional)
- App: planned 109, ok 109, fail 0, logged_in True
- Diff raw: unchanged 0, changed 105, new 4, missing 0
- Diff chrome-normalized: unchanged 9, changed 96
- Docs still: 51 unchanged

## Constraints
- Read-only product posture in narrative; this commit is docs archive only.
- If upload size limits hit, prefer `app/APP_DIFF.*` + `pages/*.txt` + reports first; screenshots `shots/` second.
