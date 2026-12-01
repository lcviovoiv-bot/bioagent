# Find and fix a problem

> Diagnose upload failures, quota pauses, missing previews, model selector visibility, and connector issues

## File fails to upload or attach

- Confirm the file is non-empty, within upload size limits, and uses a supported extension (convert legacy `.doc`/`.xls`/`.ppt` to OOXML).

## Task queued or paused at usage limit

- Check credit balance and concurrent task limits in the quota banner.

## File shows no preview

- Oversized files or compressed tracks (such as `.vcf.gz`) should be downloaded locally. Ketcher previews for `.ket`/`.rxn`/`.cdxml`/`.cml` require `enableKetcherPreviews=true` and safely fall back to plain text when off.

## Model selector missing or disabled

- Selector visibility is controlled by the `showModelSelector` build flag; when off or unset, BioAgent uses the server `default_profile`.

Still stuck? Contact `support@bioagent.cloud` with your task ID.
