# Clarification evidence browser acceptance

Run from an isolated checkout with Node 22 or 24, `npm ci`, Chrome and `playwright-core` installed. The script rejects Next environment files and `prisma/.env`, creates a private temporary SQLite database, generates the Prisma client, starts an owned local Next server and logs in with synthetic accounts. It uses real Chrome, the real workbench and session HTTP requests, deterministic offline chat, and no real model or worker. External origins are blocked.

```powershell
$env:BIOGENIUS_PLAYWRIGHT_DIR='C:/path/to/node_modules'
$env:BIOGENIUS_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe'
$env:BIOGENIUS_EVIDENCE_DIR='E:/path/to/new/empty/evidence-directory'
node tests/browser/clarification-evidence-20261028/browser-evidence.mjs
```

Overrides are optional. Evidence defaults to a new temporary directory. The script saves a screenshot, server log and JSON result. It removes the fixture database only after confirming the owned server stopped; otherwise it retains the database and fails. Prisma client generation changes generated files in the checkout, so do not run concurrently with edits or other tests.

The UI creates and submits a real clarification card. The test independently reconstructs server-canonical answers from the submitted controls and card definition, hashes their UTF-8 JSON with SHA-256, and verifies the exact evidence response over the authenticated session. It retries the same submission and checks replay and unchanged evidence. Pending cards, other accounts and conversations, missing identifiers and a forged hash are rejected. A snapshot of every application SQLite table before and after the evidence GET checks that reads create no database writes, approval, execution or financial effects. Seeded records preexist in the fixture.

This evidence establishes the stored answers for that submission only. It does not establish a plan binding, that the answers are the latest, or authorization to approve or execute a plan.

After a real UI submission persists its matching result marker, the fixture changes that card from `submitted` to `processing` and removes its outcome while retaining its claim. This simulates the persisted state of a crash window; it does not cause or prove an actual crash. Evidence GET must return 404 without writes in this state. Retrying the same submission through the real session must recover the existing result and identical evidence; the test compares every other message and database table to rule out duplicate messages, plans, runs, approvals and financial effects. The recovered card payload is expected to change.
