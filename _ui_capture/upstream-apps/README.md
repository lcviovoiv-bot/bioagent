# Upstream Biomni app captures (2026-11-06)

Read-only capture from `https://biomni.phylo.bio` on 2026-11-06, for 1:1 replication of the Target Atlas and MJFF Targets-to-Therapies (T2T) Parkinson's apps. Nothing here was created, uploaded, or edited in the product. The built bundles are the session `app/dist` assets; they do not include the database.

S3 SigV4 presigned URLs in this tree had already expired (1 hour). Before commit, the `X-Amz-Signature`, `X-Amz-Credential`, and `X-Amz-Security-Token` query values were replaced with `REDACTED`. Object paths, other query parameters, SQL, and response data are unchanged. These URLs are not fetchable.

## `sess_c33878a2075a/` — Target Atlas (beta)

Session: `https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_c33878a2075a`

| File | What it is |
|---|---|
| `index-ClxJF_0i.js` | Built frontend bundle (`app/dist/assets/index-ClxJF_0i.js`, 841544 bytes). |
| `style-DMVSIxvf.css` | Stylesheet loaded with that bundle (`app/dist/assets/style-DMVSIxvf.css`). |
| `index.sess_c33878a2075a.html` | S3 `app/dist/index.html` for this session. Asset URLs are relative (`./assets/...`). |
| `index__sess_c33878a2075a.html` | HTML as rendered in the parent iframe, including the Phylo preview bridge script. Asset URLs are absolute S3 URLs with the signature parameters redacted. |
| `app-query-capture.json` | Array of `{label, type, sql, request, response, phase, t_ms}` from iframe↔parent `postMessage` traffic (`phylo-app-request` / `phylo-app-response`, `app.query`, `app.getFileUrl`, `app.setViewState`) for dashboard load and the PSEN1 target profile. SQL and result rows are intact. |
| `app-query-capture-downloads.json` | 21 entries from a later pass over the same session: dashboard load, the PSEN1 profile route, font `app.getFileUrl` calls, and the seven profile source-file clicks. Same record shape, plus `button`, `note`, and `file` on the link clicks. Signature parameters are redacted. |
| `downloads-sources.md` | Name, byte size, and source URL for those seven external files. The files themselves are not in the repo. |

Target Atlas has no download or export that goes through `app.getFileUrl`. All 11 `app.getFileUrl` calls in the download capture request fonts under `source/public/fonts/` (`DieGrotesk`, `Signifier`, Inter). The PSEN1 profile opens with `app.setViewState` and route `/targets/PSEN1.html?ind=ad`. Its seven "source file" links are plain external links (`external_link_click (no postMessage)`, `request` and `response` null): six Mathys/Boix/Akay 2024 `aggregated_fullset.*.tsv.gz` files on `personal.broadinstitute.org`, and the Mathys lab ROSMAP 2023 `Oli_tangles.csv` on `raw.githubusercontent.com`. See `downloads-sources.md`.

## `sess_ccfd07a87353/` — MJFF T2T Parkinson's

Session: `https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_ccfd07a87353`

| File | What it is |
|---|---|
| `index-C9LEtb-p.js` | Built frontend bundle (`app/dist/assets/index-C9LEtb-p.js`, 566624 bytes). This app shipped no separate CSS file. |
| `index.sess_ccfd07a87353.html` | S3 `app/dist/index.html` for this session. |
| `index__sess_ccfd07a87353.html` | HTML as rendered in the parent iframe. The script URL is an absolute S3 URL with the signature parameters redacted. |

## Shared

| File | What it is |
|---|---|
| `urls.txt` | Iframe `blob:` sources plus every fetched resource's full S3 or API URL, with HTTP status, size, and `X-Amz-Date` / `X-Amz-Expires`. Signature parameters are redacted. Covers both sessions, including the unauthenticated `401` preview URLs. |
