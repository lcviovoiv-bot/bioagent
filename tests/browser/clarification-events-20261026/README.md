# Browser protocol acceptance — 2026-10-26

Initial baseline tested exact detached revision `b6b2fbfc03bb0e446fb6f3014607cb91a16e5a98` in `E:\ResDomain\_tmp\browser-wave-1026`, never the shared integration checkout.

Both executions used installed Google Chrome (headless), bundled Node v24.22.1 and bundled playwright-core. The isolated worktree has only a junction to existing node_modules; no package install, .env copy, account mutation, DB setup, or model invocation. All browser API calls are intercepted; unknown APIs fail 501, external origins abort. API fixtures test UI protocol only, not authenticated backend/worker/provider integration.

Final source snapshot: base b6b2fbfc plus the uncommitted 13-line GET-generation fix in BiomniWorkbench.tsx copied from the integration checkout. SHA256 in both checkouts: CEEBF5A867256812332B2082E668D449BCD3806DBBFD82DA1872876085D884D0. See final-source-snapshot.json for exact diff. Final Next results are separated into final-wave; final-next-server.log records that server session. final-startup-attempt.json preserves an early request before the restarted listener was ready.

Evidence: `E:\ResDomain\outputs\parallel-recommendations-20261026\next-wave\browser`.

- `next-page-attempt.json`: first Next navigation exceeded 120 seconds during cold instrumentation compilation; zero API requests, completed=false. Preserved as initial failure.
- `next-retry/browser-evidence.json` and six PNGs: **actual Next pages + Chrome**, all five assertions passed after compilation finished, exit 0. Production CSS/page shell visible. All APIs remain synthetic.
- `browser-evidence.json` and six root PNGs: **actual production components bundled with esbuild + Chrome**, all five assertions passed, exit 0. Uses synthetic Next navigation adapter and no production CSS; this is component protocol evidence, not visual fidelity evidence.
- First harness attempts exposed two test assumptions (client uses `?after=1`, not a Last-Event-ID header; run label truncates to 12 chars). Script corrected to match production contracts. Final harness additionally waits to see the first event before asserting 403 clears it.

Assertions: failed submit retains answers/submissionId across retry; refreshed processing disables choice and removes submit; conversation switch drops a late failed submission; bare SSE disconnect reconnects at after=1 and deduplicates repeated seq=1 before terminal seq=2; 403 clears previously visible events and stops reconnecting. Final runs had no pageerrors or unconfigured API fixtures.

Next emitted existing webpack warnings for src/lib/plot/isolated.ts createRequire and one server `The destination stream closed early` error during navigation. Browser assertions and pageerrors remained clean; these logs are not claimed resolved. Isolated DB path was still absent at completion. No production DB or credentials were read by the fixture scripts.

## Re-run

Start Next only in an isolated checkout of the exact revision (read-only dependency junction):

```powershell
$node='C:/Users/LC/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe'
$env:DATABASE_URL='file:E:/ResDomain/outputs/parallel-recommendations-20261026/next-wave/browser/unused-isolated.db'
$env:BIOGENIUS_TEST_MODE='1'
$env:BIOGENIUS_GATEWAY_TEST_MODE='1'
$env:BIOGENIUS_CONTROL_PROXY='0'
$env:BIOGENIUS_NOTIFY_ALLOW_IN_TESTS='0'
$env:NEXT_TELEMETRY_DISABLED='1'
$env:OPENAI_API_KEY=''; $env:ANTHROPIC_API_KEY=''; $env:DEEPSEEK_API_KEY=''
& $node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port 4398
```

In another shell in the same isolated checkout, after cold compilation is ready:

```powershell
$env:BIOGENIUS_BASE_URL='http://127.0.0.1:4398'
$env:BIOGENIUS_EVIDENCE_DIR='E:/ResDomain/outputs/parallel-recommendations-20261026/next-wave/browser/next-retry'
& $node tests/browser/clarification-events-20261026/browser-evidence.mjs
```

For the lighter component harness, start `& $node tests/browser/clarification-events-20261026/harness.mjs`, then run browser-evidence.mjs with BIOGENIUS_BASE_URL=http://127.0.0.1:4399 and BIOGENIUS_BROWSER_SCOPE explicitly describing the synthetic routing/component-only scope. Use a separate evidence output directory per scope. Stop owned services after testing. Browser closes in finally.


Runtime overrides: BIOGENIUS_PLAYWRIGHT_DIR points to the package-resolution directory containing playwright-core; BIOGENIUS_CHROME selects the installed Chrome executable; BIOGENIUS_BASE_URL selects the loopback server; BIOGENIUS_EVIDENCE_DIR selects an independent output directory; BIOGENIUS_BROWSER_SCOPE must describe actual component/Next scope; BIOGENIUS_BROWSER_NAV_TIMEOUT is the navigation deadline in milliseconds (default 120000, cold Next may need 300000). The harness also honors BIOGENIUS_EVIDENCE_DIR for its generated bundle. No package or browser installation is performed.

After the successful final-strict run, the packaged scripts received trailing-whitespace and EOF cleanup only. The evidence directory retains executed-browser-evidence.mjs and whitespace-normalization.json, so the original execution hash remains verifiable; the production-source hash is unchanged.

The resume assertion uses exact URLSearchParams after === '1' (not substring matching). Final strict-script results and matching script/source SHA256 are recorded separately when rerun after this tightening.

Final acceptance: final-strict/browser-evidence.json completed=true, five assertions passed, exit 0, pageErrors=[], no unknown APIs; six screenshots. This is the final result for the actual Next pages and final production source snapshot with the tightened exact cursor assertion. Embedded source SHA256: ceebf5a867256812332b2082e668d449bcd3806dbbfd82da1872876085d884d0. Embedded executed script SHA256: 91fbbf028aa4847822dd65c74cf71a5f13b75fe59b34d69d749fdee0ace180f6. Both workspaces' script hashes matched. The prior final-wave also passed all five, before assertion tightening; its 99-failure.png belongs to the preserved cold-page timeout and is not a final result. Final strict directory contains no failure image.

After the final run, owned Next listener 4398 and component harness 4399 were stopped. Browser contexts close in finally. The isolated unused-isolated.db path remained absent. Retained worktree contains only the authorized uncommitted production file copy plus this test directory; no commits made.

Re-run strict final acceptance with BIOGENIUS_EVIDENCE_DIR ending in /final-strict and BIOGENIUS_BROWSER_NAV_TIMEOUT=300000 after starting the isolated Next server above. Copy the final production file first and verify its expected hash if reproducing the final snapshot rather than the clean b6 baseline.
