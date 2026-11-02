# Clarification completion fault browser acceptance

Run only in an isolated checkout containing the exact changes under review, with Node 22 or 24, `npm ci`, Chrome and `playwright-core`. The script rejects environment files, creates a private disposable SQLite database, starts an owned local Next server and uses synthetic accounts, real Chrome, real UI submissions and real authenticated HTTP. No production database, A1, network model, worker, or mocked API is used; external origins are blocked. Prisma generation mutates generated files in the checkout; do not run concurrently with edits or other tests.

```powershell
$env:BIOGENIUS_PLAYWRIGHT_DIR='C:/path/to/node_modules'
$env:BIOGENIUS_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe'
$env:BIOGENIUS_EVIDENCE_DIR='E:/path/to/new/empty/evidence-directory'
node tests/browser/clarification-completion-fault-20261028/browser-completion-fault.mjs
```

Overrides are optional. The script writes JSON results, screenshots and the server log to a new temporary evidence directory by default. It deletes the fixture only after the owned server stops; otherwise it retains the database and fails.

It also toggles the notification preference and reloads to verify that the
external-store value survives hydration and persists in browser storage.

For separate cards and conversations, fixture-only SQLite triggers intercept precisely the original card's processing-to-submitted payload update, using `RAISE(IGNORE)` and `RAISE(ABORT)` respectively. Each real UI submission must return retryable 409, show the error rather than success, persist a real result marker, and leave the card processing. Competing IDs and changed answers, plus another account, must be rejected without database writes. After reload and trigger removal the real retry control must send exactly the original submission and get replay, show authoritative submitted state, and leave all non-message tables and other messages unchanged. The test records a failure if the UI retry is unavailable; a real authenticated HTTP fallback only diagnoses server recovery and never counts as a successful UI retry.

For the IGNORE case, the fixture ages the processing card beyond its normal TTL and checks recovery with a later pending clarification. If the real turn did not create a successor, a fixture message cloned from the server-authored card is inserted; the evidence records which source was used. The successor must stay pending and retain its submit control.

The test uses deterministic offline chat and seeded data, not a real model, worker, crash, or production database. Separate new cards also race the genuine UI request with a second real HTTP request, once with identical submission and once with a competing ID and changed answers. The script checks one durable result marker, bounds the creation of listed plan, execution and financial rows, and recovers the winner without repeat effects. After recovery it races identical replays and a competing answer without writes. Request arrival order is nondeterministic; this is not an exhaustive concurrency or crash test. It compares all application tables around retries and rejection, rather than proving that the initial submission has no legitimate effects. `node --check` does not constitute browser acceptance.

The IGNORE case also checks a later pending clarification while the original card remains processing. It uses a real successor from the result if present; otherwise it explicitly inserts a fixture assistant message containing a clone of the real card with a new ID and pending state. The evidence JSON records which source was used. Authenticated history must show the older card processing with its original retry submission and the successor pending; after reload and UI recovery, the original is submitted and the successor remains unchanged and unique. Fixture insertion establishes a persisted ordering scenario, not proof that the deterministic chat generated a successor.

For each real faulted card, the authenticated `GET /api/chat/clarification-evidence` uses the card and submission from the actual UI request and the canonical hash from the persisted processing payload. While completion has failed, owner and foreign-account reads must both return 404. After the same submission recovers through the UI, the owner read must return 200 with the canonicalized UI answers and the persisted processing and submitted answers; a foreign account and the owner's other conversation must return 404. Every evidence GET is bracketed by snapshots of all application tables and must have no database effects. The two fault scenarios additionally compare execution and billing tables and wallet state with the seeded baseline. The JSON records independent assertions and SHA-256 hashes of the evidence helper and route.

This endpoint provides point-in-time historical answer evidence only; it is not approval, proof of A1 execution, or an authorization token. The later successor can be explicitly fixture-injected as described above, and is not proof of a model-generated successor.

After reload and before recovery, the processing card must display every original answer: option buttons have the expected `aria-pressed` values and text controls retain the submitted values. Every answer control must be disabled while the retry control remains available.
