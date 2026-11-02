# CNY refund core — isolated review candidate

**Not deployable.** This standalone Go module and experimental schema are for review only. They do not add a production migration, HTTP route, provider client, scheduler, or active payment/refund integration. The public constructor remains disabled; the private test-only factory exercises transactions against a disposable database. Do not run the schema against production or treat these results as real refund acceptance.

The candidate was designed against payment PR #411 at head `478cae761ca37ff57f529f1c293710bc11d40f03`; the PR is design context, not a claim that this module was integrated with that branch. Historical mixed/unknown-currency balances are not migrated. Enabling CNY credit or refunds still requires global arbitration between old and new writers, channel readiness and reconciliation, database authorization, and an independently reviewed rollout.

## Evidence and repairs

- Job **7282403** stopped before Go tests because the offline module cache lacked a dependency; its worker reported cleanup, but the supervisor did not publish a final receipt. See `evidence/7282403/`.
- Job **7282406** ran the PostgreSQL tests and exposed `SQLSTATE 42725: operator is not unique: - unknown`. The candidate explicitly casts the refund amount to `bigint` before negation, with an assertion on persisted amount/available/held deltas. The supervisor also exposed a compute-node compatibility issue: Linux 4.19 lacked both the expected proc children file and pidfd. See `evidence/7282406/`.
- The repaired supervisor scans proc state and uses a PID-anchored fallback where pidfd is unavailable. It publishes an atomic, conservative receipt; the Python smoke suite covers the error and cleanup paths. Independent review found no remaining blocking issue in the tested snapshot.
- Job **7282410** ran `go test -mod=readonly -tags=cny_refund_postgres -p 1 -count=1 -timeout=12m ./refundcore` with Go 1.26.10 linux/arm64 and PostgreSQL 16.4. The raw log reports **package-level pass**; it is not a verbose per-test log. The source contains 12 named tests, seven PostgreSQL integration tests and five other tests. Worker and supervisor receipts report pass and confirmed cleanup, with no forced kill or remaining adopted/group processes. See `evidence/7282410/`.
- The scheduler records 2 CPUs and 4 GiB requested, 20-minute limit, but the allocation and billing were an entire 64-CPU node. This evidence does not imply channel, production migration, or external provider validation.

`SOURCES.sha256` is the complete eight-file job input manifest. Its SHA-256 is `f3af7172c9080a46c0216ddc9c1ebf6ff3f04f70b2011fb72918c1af2a4cc658`. The job and receipts live under `evidence/7282410/`; raw outputs of the two failed jobs are retained separately. Re-run or deploy nothing merely because these artifacts exist.
