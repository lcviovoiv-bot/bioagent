# Authenticated workbench and durable event browser acceptance

This test starts a real local Next server and drives the active workbench route
with Chrome. It creates a fresh, disposable SQLite database, initializes its
schema, seeds two users and conversations, and logs in through the real API.
Local business API requests reach the actual route handlers; only requests to
other origins are blocked. No production environment file or database is used.

The test covers clarification creation, submission and reload, conversation
switching, another account's access denial, and the real persisted-event SSE
endpoint's cursor handling and browser timeline, including offline transport and
two server restarts with the same browser page and private database. It checks that clarification
does not create plans, jobs, bills or additional runs or change the wallet, and
that cross-account and cross-conversation submissions leave the card unchanged.

The chat engine uses deterministic offline mode. Event rows are seeded or inserted
by the fixture; the test stops its own Next process to close existing sockets
while Chrome is offline, then verifies a second restart while online. It does not
exercise a real worker, external model, scientific result, an independent network
outage without a server stop, or the full T04/T23 acceptance gates.
The test forwards Next's development hot-reload WebSocket during setup, then
suppresses its server messages during outages so they cannot reload the page;
business API and SSE traffic remain real.

## Run

Use an isolated, clean checkout with Node 22 or 24, `npm ci`, a generated Prisma
client, installed Chrome, and `playwright-core`. Do not place `.env` files in
the checkout. The script creates its own database in a unique OS temporary
directory and rejects a checkout containing a Next development environment file
or `prisma/.env`.

```powershell
$env:BIOGENIUS_PLAYWRIGHT_DIR='C:/path/to/node_modules'
$env:BIOGENIUS_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe'
$env:BIOGENIUS_EVIDENCE_DIR='E:/path/to/a/new/empty/evidence-directory'
node tests/browser/real-clarification-20261028/browser-evidence.mjs
```

The environment overrides are optional. Without an evidence directory override,
the script creates a separate unique temporary directory and prints its path.
The evidence directory must be empty: it receives the JSON result, server log,
and screenshots. The script stops its server process tree and removes its
temporary SQLite directory. If it cannot confirm server shutdown, the fixture
is retained and the run is marked failed. Test credentials are synthetic and
never printed.
