# Clarification and stale approval negative acceptance

Run from an isolated checkout with Node 22 or 24, `npm ci`, Chrome and `playwright-core` installed. The script rejects Next environment files and `prisma/.env`; it creates a private temporary SQLite database, generates the Prisma client, starts an owned local Next development server, logs in using a synthetic account and uses a real Chrome workbench. Local HTTP requests reach Next routes; external origins are blocked. It uses deterministic offline chat, no real model, A1 or worker.

```powershell
$env:BIOGENIUS_PLAYWRIGHT_DIR='C:/path/to/node_modules'
$env:BIOGENIUS_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe'
$env:BIOGENIUS_EVIDENCE_DIR='E:/path/to/new/empty/evidence-directory'
node tests/browser/clarification-approval-negative-20261028/browser-evidence.mjs
```

Overrides are optional. Evidence goes to a new temporary directory by default. The fixture database is removed after confirmed server shutdown; if shutdown cannot be confirmed it is retained and the run fails. The script writes screenshots, server log and JSON evidence. It modifies generated Prisma client files in the checkout, so do not run concurrently with edits or other tests.

Two separate checks are made. First, a real UI question creates a clarification card; the required answers are submitted through the UI, persisted and restored after reload. Counts of plans, revisions, approvals, runs, jobs, bills, ledger entries, events and tool invocations, plus the wallet balance, are unchanged from before the UI interaction. Seeded runs and events preexist and are included in the baseline.

Second, **after** that check, the fixture independently inserts a locked plan, waiting run and pending revision with a computed initial input hash. An authenticated HTTP request supplies a deliberately stale hash and must receive `409 input_hash_mismatch`. The fixture then changes the plan directly and submits the original matching run/revision hash; the server must return `409 plan_inputs_changed`. Run, revision and wallet records and execution, event and billing counts remain unchanged in both cases. These negative tests do not prove a valid approval would succeed. Clarification answers do not automatically modify or invalidate this independent revision; no causal relationship is asserted.

Finally, the research UI displays a warning from the independently seeded pending revision. Checking the warning survives a detail refresh of the same run and revision; switching to another run and back clears it; after the fixture directly supersedes revision 1 and inserts revision 2, refreshing clears it again. These are in-page detail refreshes, not browser reload persistence. No approval button is clicked and no execution is started. Revision changes are fixture operations unrelated to clarification.
