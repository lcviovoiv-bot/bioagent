# APP / MJFF app.query integration — 2026-11-07

Captured with a live Biomni CDP session:

```text
target_atlas_dashboard       7,729,908 bytes
target_atlas_APP_profile     1,751,247 bytes
mjff_dashboard                 528,972 bytes
mjff_TMEM175_profile           187,852 bytes
```

Source: `APP_MJFF_app.query.json` (4 requests, all with responses).

## Data files

```text
public/bioagent-apps/atlas/app-query-data.json   12,016,643 bytes
public/bioagent-apps/mjff/app-query-data.json       719,194 bytes
```

Atlas now has dashboard + PSEN1 + APP profiles.
MJFF now has dashboard + TMEM175 profile.

## Bridge

`AtlasView` loads the correct snapshot by app id and matches:

- Atlas dashboard: `dashboard_profile_parameter`
- Atlas profile: `exact_match`
- MJFF dashboard: `jsonb_build_object('targets'`
- MJFF profile: `target_profiles`

Both apps now render in production iframes. Dev still uses the native surfaces.

## Verified

```text
Atlas APP profile:  Target profile / APP / amyloid beta precursor protein
MJFF dashboard:     Parkinson's ... T2T / 229 targets
MJFF TMEM175:       Target profile / TMEM175 / rank #1
```

Screenshots:

```text
E:/ResDomain/_tmp/a1chat/app-profile.png
E:/ResDomain/_tmp/a1chat/mjff-dashboard.png
E:/ResDomain/_tmp/a1chat/mjff-profile.png
```

## Still missing

- Other Atlas/MJFF state snapshots (column weights, 2x2, other targets)
- GPU image (billing free tier blocks accelerator creation)
