# Resource decision browser acceptance

Runs Chrome against the actual local Next HTTP routes and a new private temporary SQLite database. Login uses the real session API; only external-origin browser requests are blocked. Run in a separate checkout with installed dependencies and generated Prisma client, no Next development `.env` files or `prisma/.env`. This test owns and stops its Next process tree, and removes the private database only after verifying shutdown. It records revision, file hashes, assertions, screenshots and server logs in a new empty evidence directory.

```powershell
$env:BIOGENIUS_PLAYWRIGHT_DIR='C:/path/to/node_modules'
$env:BIOGENIUS_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe'
$env:BIOGENIUS_EVIDENCE_DIR='E:/path/to/new/empty/evidence-directory'
node tests/browser/resource-decision-20261028/browser-evidence.mjs
```

Overrides are optional; the default evidence directory is a unique OS temporary directory. Page size is set to two to exercise a boundary. Events are deliberately inserted out of sequence into the fixture database; the real SSE endpoint must emit them sorted, respect query and `Last-Event-ID` cursors, and drain multiple pages. SQLite must reject duplicate sequence numbers. Chrome verifies actual timeline content and switching between runs from the same and different conversations, then holds a mounted page through a server restart and checks resumed cursor and no duplicate rows. A second session of the same user can resume; a different user receives 404. HMR messages are suppressed after initial compilation to prevent a restart from replacing the document.

This is a transport and UI acceptance fixture. One real run-detail response is proxied and delayed to force a stale-refresh race; a separate selection request is intentionally aborted. Pagination and restart assertions use unmodified SSE. A separate browser test proxies an actual completed SSE response, replays a frame or reorders its frames, and checks duplicate suppression and gap rejection. The proxy deliberately changes delivery; this is not an unmodified server stream. Resource decision rows are directly seeded, not created by a real producer, worker, registry, or production A1. A second session is tested at HTTP level, not as a simultaneous second mounted UI.
