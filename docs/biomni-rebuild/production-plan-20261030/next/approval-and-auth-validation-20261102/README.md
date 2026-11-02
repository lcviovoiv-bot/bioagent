# Approval and authentication validation progress — 2026-11-02

This is an incremental implementation/evidence update. All original research requirements and unresolved production acceptance gates remain in scope. Production has not switched and A1 has not been enabled by this work.

## Published implementation

- Main was re-read as dcb3d65949c0f382ced0c4782e251076d39a4155.
- PR430 now has head f1f79fb0075250bdbc310aa08d421670a56dfeba, stacked on PR427/426/424. The actual authenticated approval transaction freezes the original reviewed plan/budget UTF-8 bytes, model binding, operator execution policy and pinned image digest. Missing/invalid execution policy rolls back run/revision/model/evidence before funding. No production configuration was created.
- The first slice passed 41/41 local combined tests and full repository TypeScript checking. Independent security review found no draft blocker. Exact-head run41385143764 passed Linux contracts and the new authorization step, but two old A1 integration fixtures lacked the newly mandatory execution policy (294/296 original-suite tests passed). The correction only supplies bounded synthetic policy fixtures; 14/14 targeted tests passed. Original failure logs and corrections are retained in PR430. Replacement exact-head run41385560213 completed successfully for f1f79fb0075250bdbc310aa08d421670a56dfeba; Linux and Node integration are green. Windows workflows remain separately queued and are not implied to have passed.
- PR426 run41382739753 and PR427 run41383079893 both passed Linux contracts and Node integration. Windows checks remain queued. The previously observed main settle-and-figures job125027854183 completed successfully at 2026-11-02T03:26:22Z; the Windows runner was not restarted.
- PR428 d246b0c5d86c3ae6c1d4d3b763fd6ed98f8dc682 adds a candidate ARM/x86 payment isolation launcher and capability probe. The owner reports 10 offline tests; the probe received independent read-only review. It has not run on Tianhe and proves no actual Next/Go/PostgreSQL isolation yet.
- A1 owner reports PR429 ec88b2299a6e5238b15d6008385e4f54990a6305 (watchdog coordinator), PR431 9ead5c44a45a23ed202d40e038ef69c444379503 (strict Python frozen-byte policy verifier), and PR432 43a540230b63a33c19f8f5c953994d957d56e04f (fixed session-payload entry/build candidate). Reported local tests and synthetic container cleanup are not production acceptance. The payload image is a local fixture, not a verified registry production image; live fencing/authority/cleanup remain open. Python additionally rejects duplicate JSON keys and payloads over 1 MiB; cross-language acceptance policy still needs explicit alignment.

## Exact-source Tianhe authentication validation

The source is reconstructed from immutable main dcb blobs plus PR420 publication records through c663eb4b8d2eb05f051000fe9273439ba8857c8b. It is explicitly not a Git checkout. The manifest/verifier confirms 49 final files, modes and complete control subtree with no extras or missing blobs. Source records are preserved here; the same 49 files were not modified during harness corrections.

- Probe7282350: COMPLETED, exit0, cn6169 ARM64, 46 seconds. Offline test dependency graph resolved; private PostgreSQL17.11 loopback query succeeded; independent shutdown/pid/password-file checks confirmed cleanup. This is environment preparation, not Go authentication test acceptance.
- Fulltest7282362: FAILED exit1 before Go tests because inherited locale was invalid. PGDATA was not created; password file removal was confirmed. Corrected with explicit C locale and UTF-8 database encoding.
- Fulltest7282363: FAILED exit32 before Go tests because PostgreSQL rendered the inet address as 127.0.0.1/32 while the strict guard expected 127.0.0.1. PostgreSQL did start and was then confirmed shut down; pid/password files absent. Corrected with host(inet_server_addr()) while retaining exact database-name and loopback equality.
- Independent review then fixed two evidence-classification defects before another submission: separate Go stderr from JSONL, and reject test-level skips/failures while requiring actual auth/demopolicy/billing tests and package completion. The db package's no-test-files result is recorded separately.
- Final script SHA256: 3c59baabeb9d94d364b894017f172948000b169e646eb2f215c78ba566b1b758. It requests 2 CPU/8G/20 minutes/no-requeue, unique private caches/PGDATA/databases, offline module dependencies and pinned source verification. Job7282375 was submitted once and observed PENDING(Resources) on healthy but occupied cn6169. Follow this same job; never resubmit because polling times out. Acceptance requires exit0, all required test gates passing with no test skips, and PG_CLEANUP=confirmed together.

Raw failed logs are intentionally retained alongside the successful probe, exact-source records, corrected script and review-driven correction relationship. No failed or queued run is counted as a pass.

## CI queue management

The second bounded cleanup verified and cancelled 12 obsolete queued runs from older heads of still-open PR425 and PR362, each with a current-head replacement of the same workflow and no in-progress job. Machine-readable run/replacement and read-back cancellation evidence is ci-superseded-batch2.json. Current-head checks and in-flight/main jobs were preserved. This does not clear or certify the entire queue.

## Next implementation and acceptance gates

1. Finish job7282375 and inspect raw tests plus exact private database cleanup. Publish the result without losing either failed attempt. Then run the separately reviewed lightweight payment-isolation capability probe in its own private directory/job before any Next/Go/PG E2E attempt.
2. Finish PR430 replacement exact-head CI and integrate reviewed changes without treating queued Windows checks as green.
3. Coordinator owns Node execution-grant migration, trusted key custody and internal stage/claim/renew/cancel routes. Read-only mapping confirms grant/ticket/resolver primitives currently have no production construction/call sites; the grant table has only an exported DDL constant. Issue must occur after funding under the actual dispatch lease, not inside the approval transaction. Internal routes derive owner/project/revision/content from authoritative records, never request-provided manifests.
4. Coordinate Python online claim and independent supervision with Node. Stage permission must not consume the execution start claim. Only the actual executor may act on a fresh start decision; reconcile cannot spawn. Cancellation, expired leases and unknown create outcomes must prevent stale starts and retain billing holds until verified stopping/cleanup. Both old shared-token A1 RPC routes and native adapter fallbacks must be closed as part of activation, not merely one scientific-data branch.
5. A1 owner implements policy/codec compatibility, actual fixed payload image and enforced controller/payload resource limits. Real provider usage, model revocation, artifacts, monitored recovery and rollback on Windows378 remain unaccepted. Synthetic keys/models/images do not close these gates.
6. Payment CNY live channels, refunds, historical ledger semantics and paired Next/Go deployment remain required. The payment launcher is a capability candidate, not a substitute for real acceptance. Public-brand and login changes remain independently scoped; PR418 background alignment is not yet a production deployment.

No production GO is claimed. Draft source publication, offline contract validation, real isolated database tests and real production behavior remain separate evidence classes.
