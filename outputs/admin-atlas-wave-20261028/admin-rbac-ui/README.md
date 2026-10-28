# Organization team UI and scoped discovery evidence

Base: `aa9686b0e8b806cfec8e3b5d8eec3c9441505ee8`.
Final tested code: `a19402e5e98dafb78f62c589a049538a7e488d37`.
Workspace: `E:\ResDomain\_tmp\rbac-ui-20261028`.

## Changes

- Existing user navigation `/workbench/settings/team` now mounts organization selection and the existing member manager. The old nonfunctional create-team placeholder is replaced on this page; shared settings/navigation files remain unchanged.
- New authenticated `GET /api/organizations` discovers only the current user's active legal owner/member memberships in active organizations. Its rows/count use one Serializable transaction, a stable createdAt/id order and bounded pagination (take 1–50, skip 0–100000). Projection is id/name/role only. Errors are 503 rather than invented empty lists. Every explicit response is private/no-store.
- Existing member GET now performs current membership authorization, scoped rows/count and successful audit in one Serializable transaction, with private/no-store responses. Real two-connection SQLite tests exercise concurrent revocation: when the read holds the write lock, revocation cannot commit until the read completes; after revocation commits, the next read is denied. The test also rejects a successful stale read if the external revocation can commit first.
- Member mutation origin validation now uses the existing server-controlled `BIOGENIUS_PUBLIC_URL`. It never trusts Host or forwarded headers. Default ports normalize; explicit empty/opaque origins, credentials, path/query/fragment origins and mismatches fail closed.

## Deployment compatibility change

**Production (and any environment other than development/test) must configure `BIOGENIUS_PUBLIC_URL` to a valid HTTPS URL without credentials before authenticated member mutations can succeed. Missing/invalid/non-HTTPS configuration returns 503, including requests without Origin.** This is intentional fail-closed behavior and can block existing deployments until configured. Only development/test may fall back to Request.url when no configuration exists.

Once trusted configuration is valid, absent Origin preserves the existing CLI/token behavior; explicit empty or `null` Origin is rejected. No new reverse-proxy Host/forwarded trust mechanism is introduced. This change is scoped to member mutations, not a claim that all platform CSRF handling is unified.

## Verification

- `verified-tests.log`: 37/37 tests pass, 0 failed/cancelled, against the final code SHA. Command:
  `node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/organization-discovery-api.test.ts tests/organization-member-management.test.ts tests/organization-scoped-api.test.ts`
- `typecheck-final.log`: `node node_modules/typescript/bin/tsc --noEmit --incremental false`, exit 0.
- `lint-final.log`: targeted ESLint of the eight changed source/test files, exit 0.
- `browser-results.json`: real headless Chromium against local Next webpack on port 44031 and a disposable SQLite database, exit 0. It binds `a19402e5...` and records all six completed groups:
  1. Anonymous API list/mutation 401 and workbench login redirect.
  2. Ordinary member page hides management; direct member GET/PATCH still return 403.
  3. Owner sees the real mounted component; foreign organization reads/writes return 403.
  4. An explicitly labeled latency test delays an unchanged response fetched from the real server; switching A→C prevents the delayed A result from replacing C's members.
  5. Owner submits a real UI permission change (PATCH 200). The same revoked member cookie subsequently has no organization listing and GET/PATCH 403.
  6. Primary owner revokes a secondary org-admin. That same cookie loses org-a mutation/discovery while retaining independently authorized org-c.
- Screenshots visually inspected: `member-denied.png`, `owner-mounted.png`, `revoked-membership.png`. These are synthetic accounts in the real application, not production user evidence.

## Reproduction resources

The checked-in seed script always allocates its own new temporary directory and database before any Prisma writes. It emits an accounts-file path; credentials remain in that external temporary file and are not committed. Dependencies are reused read-only via a node_modules junction; no install or generate was run.

Use bundled Python in process PATH for the existing scoped test fixture:
`C:\Users\LC\.cache\codex-runtimes\codex-primary-runtime\dependencies\python`.

Browser setup: run `node node_modules/tsx/dist/cli.mjs tests/browser/organization-members-20261028/seed.ts`; set DATABASE_URL from its private accounts file, BIOGENIUS_TEST_MODE=1, BIOGENIUS_CONTROL_PROXY=0, NEXT_TELEMETRY_DISABLED=1, BIOGENIUS_PUBLIC_URL=http://127.0.0.1:44031; start `next dev --webpack --port 44031 --hostname 127.0.0.1`. Set BIOGENIUS_PLAYWRIGHT_DIR to `C:\Users\LC\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\node_modules`, BIOGENIUS_GIT to the local Git executable, then run `node tests/browser/organization-members-20261028/browser-evidence.mjs <accounts-file>`.

The local test server was stopped after verification. No production system, paid computation, auth/session core, CI or unified plan was changed.

## Failures retained and limitations

- Multiple-context browser attempts intermittently stalled before owner-page hydration (no owner shell/discovery requests); `browser-failed-attempt.*`, `browser-context-failure.json` and `failure.png` retain diagnostics. A separate owner-only browser passed (`owner-diagnostic.log`). The final test uses one browser/context/page with explicit cookie identity transitions and full navigation, and records chunk responses, navigation and failed requests. This is not a claim that the underlying intermittent dev-browser behavior has been fixed.
- `browser-selector-failure.json`/`selector-failure.png` retain an overly exact test locator failure; matching the actual accessible combobox name fixed the test.
- `browser-origin-failure.json` retains the real same-origin PATCH 403 caused by Next's localhost URL normalization. The trusted public-origin change fixes that behavior; Host-based permissive matching was rejected during review.
- Session authentication still occurs before transactions and uses existing Next/Go identity mapping. Concurrent session revocation is not made atomic by this work. Membership revocation is covered; no session-core guarantees are added.
- Discovery metadata reads are not new audit events. Member GET/PATCH retain their audit behavior, including documented failure-audit outage limitations from the earlier member API delivery.
- Invitations/new members, primary-owner transfer, platform-admin writes, files/machines/sharing/export rights, all 28 admin entrances and production verification remain outside this delivery. T30/T31/T33 are not marked fully accepted.
