# Atlas app.query bridge — 2026-11-06

## Data

Captured `app-query-capture.json` contains 22 messages:

```text
dashboard_load_1   app.query   ~7.7 MB response
target_profile_1   app.query   ~2.5 MB response (PSEN1)
app.getFileUrl     19 messages (fonts)
app.setViewState   1 command
```

Extracted to:

```text
public/biomni-apps/atlas/app-query-data.json
public/biomni-apps/atlas/fonts/*.otf|woff2|ttf
```

The app iframe HTML was rewritten to local JS/CSS and `parentOrigin: "*"`.

## Bridge

`AtlasView` now:

- injects the upstream Atlas app in a production iframe
- listens for `phylo-app-request`
- answers `app.query` with the captured response
- matches dashboard by `dashboard_profile_parameter` and profile by `exact_match`
- answers `app.getFileUrl` with local font paths
- acknowledges `app.setViewState` commands

## Verified

Dashboard iframe loaded:

```text
Target Atlas — Alzheimer's Disease
147 targets
APP / PSEN1 / PSEN2 / APOE / ...
```

PSEN1 profile loaded:

```text
PSEN1
presenilin 1
Executive Summary / Genetics / Baseline Expression / ...
```

Screenshot: `E:/ResDomain/_tmp/a1chat/atlas-profile.png`.

## Not yet

- Capture dashboard has Column Weights open; bridge does not auto-open it.
- Capture target_detail is APP, but only PSEN1 profile data was captured.
- 2 font files (inter-600/700) expired before download.
- MJFF has no captured app.query data yet.
```
