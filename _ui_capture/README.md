# Biomni UI capture sync

Synced from the local collector at `D:/Bioserver/_ui_capture/pages/` for product structure parity.

- Origin: `https://biomni.phylo.bio`
- Contents: HTML DOM snapshots, PNG screenshots, `index.json`, and capture probe reports
- Sanitization: emails, Bearer/JWT/Stripe-looking tokens, cookie attribute values, and password input values were redacted in text files before commit. Raw PNGs are screenshots of a logged-in workspace and may show private task titles or filenames; treat as private evidence inside this private repo.
- Do not treat marketing-site 404 routes (`/account`, `/billing`, `/help`, `/hpc-jobs`, `/sessions`, `/workbench`, and some `/pipelines`/`/projects/new` page-* hashes) as product surfaces.
- Payment/submit buttons were not clicked during capture.

See `pages/index.json` for the capture inventory.

Built frontend bundles and the Target Atlas `app.query` capture for 1:1 replication live in `upstream-apps/` (captured 2026-11-06). Presigned S3 signature parameters in that tree are redacted.
