# Windows 378 A1 payload REPL fixture and capability revocation

This is an experimental, non-production slice based on merged PR #405. No Docker executor is registered, A1 preflight is not bypassed in the production path, and this evidence does not establish a real Biomni A1 run.

## Local REPL and sealed-input primitives

On user-confirmed host `DESKTOP-PDFF378`, a small fixture image contained the existing `a1_sandbox_payload.py` and the cached Python 3.12 standard library; it contained no complete Biomni controller, scientific dependency set, R runtime, broker client or approved user data. The cached base was `python@sha256:d50fb7611f86d04a3b0471b46d7557818d88983fc3136726336b2a4c657aa30b`. The local fixture image ID was `sha256:efccaba7d623ef5f0ed6ea6cc8b569ecb73d22a37d820a1911d396b051f13c85`, and the payload source SHA-256 was `83fe8ecf331c8b50d619abf9807d6c522a5021a0cdc0dfd86d36557576ff3333`.

The build used a two-file D: context, `--network=none` for build steps and `--pull=false`, with cached base layers. Docker BuildKit nevertheless contacted the registry for metadata/authentication; the build was not fully offline. No provider request, model credential or paid resource was used.

`result.json` records a real constrained-container fixture: two synthetic Python calls retained state; simple checks found no Docker socket, no common model API credentials and no successful connection to a documentation-only IP; a synthetic memfd was sealed and write protection was observed; the new bounded streaming seal helper checked synthetic size/SHA, re-read the sealed fd, rejected mismatches and closed failed fds; and a 5-byte synthetic artifact was validated in memory using start/chunk/end/done frames and SHA. The artifact was not published. Docker reported removal of the owned fixture container; A1 cleanup proof remains unknown. The sealed test used trusted synthetic bytes, not a user approval, not a broker and not a cross-process input transport.

The stateful frame client rejects malformed frames, wrong IDs, bad artifact chunk order/hash, over-limit content and ambiguous I/O. It returns validated but **untrusted and unpublished** artifact bytes; cleanup must be independently proven before publication. Its test transport is fixture-only and is not suitable as a production interruptible Docker transport.

## Broker capability revocation

A controller-only run/revision revocation route is default disabled. Ledger initialization nevertheless creates an additive `revoked_capabilities` table even while that route is disabled; upgrade, backup, rollback and mixed-version behavior require validation before deployment. Revocation serializes with reservation and control issuance in SQLite, refuses later authorization/replay/reissuance, and leaves already reserved calls available for finalization or unknown-cost recovery. It cannot cancel a provider request that was already reserved; such requests may still be sent or complete. This adds no debit to the user and does not replace the existing signed usage/close reconciliation or prove controller-to-broker transport.

## Tests and remaining gates

On the exact local source: 13 frame tests, 2 seal validation tests and 8 revocation tests passed with Python stdlib, including isolated SQLite and loopback HTTP using synthetic credentials only. Independent security review found no remaining actionable blocker in these limited primitives. The revocation race test uses separate ledger instances, but does not force every possible transaction interleaving. Heavy integrated testing belongs on Tianhe.

Still required: a real Docker-backed A1 executor paired with RPC cancellation and durable identity/restart reconciliation; a trusted interruptible transport; approved-input staging and binding (including the cross-process delivery of sealed fds); publishing only after verified whole-run cleanup; fixed full scientific/controller/R runtime and data; aggregate controller plus payload budgets/admission; exclusively broker-bound networking and signed usage/close; receipt and revocation integration; true provider/restart/recovery and authenticated end-to-end validation. Do not enable A1 or modify production based on this fixture.

`dependency-probe.json` records an explicit import-discovery probe inside the fixture image: pandas, python-dotenv, pydantic, langchain_core, langgraph and langchain_openai were not present. The repository A1 entrypoint imported pandas, dotenv, langchain_core and langgraph; its checked source SHA-256 matched `SOURCE.lock.json`. The fixture therefore cannot run the full A1 controller and is not a scientific environment.

`transport.json` records the POSIX nonblocking-pipe unit suite run inside a separate constrained Linux fixture container with no host mounts or network: 11 tests discovered, one Windows-only test skipped, 10 passed, and Docker confirmed removal. The transport deliberately rejects native Windows; a trusted Linux controller must own its exclusive pipes and Docker lifecycle. This is a pipe test with local subprocesses, not an A1 controller, actual Docker-attach integration, or proof of cleanup.
