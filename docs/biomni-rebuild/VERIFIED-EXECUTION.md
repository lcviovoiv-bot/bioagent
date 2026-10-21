# Verified execution repair acceptance

This integration branch reuses the existing PR implementations and fixes their review findings. Original implementation worktrees remain untouched.

Required evidence before claiming this repair complete:

1. Failed Nextflow freeze or missing portable pin cannot become submittable; a caller-supplied pin state without a complete source commit cannot pass compose.
2. Lake access verifies actual bytes and size and rejects symlink escapes; truncated/duplicate-gene Airway input cannot receive a production freeze.
3. An artifact download returns the exact stored bytes, after owner/run/project and actual digest/length validation; public metadata hides storage URIs. Modified files and cross-project rows fail closed.
4. One authenticated run binds a real uploaded sequence file and approved budget, freezes the original wallet, executes a fixed upstream Biomni tool in a child process, records real events and an immutable result, settles once, and downloads that result through the authenticated API. No mocked tool result or mocked financial ledger qualifies.
5. A changed input, refused approval, failed execution or repeated approval cannot create an unauthorized execution/charge; cancellation retains funds unless process exit is confirmed.
6. Scientific warning acknowledgements are computed by the server and bound to the approved revision. Resource retrieval reaches an actual agent prompt or approved run observation.

The first local replay uses Biomni's locked `find_restriction_sites` source with Biopython and independently checks its sequence/enzyme outputs. It does not establish full A1, Airway/DESeq2, HPC/GPU, or all A01–A17 acceptance. Those original goals remain unchanged. No production deployment or paid model call is part of this repair.

## User entry and runtime configuration

The Research workbench offers a sequence upload and enzyme list, then explicitly creates and locks a draft through `/api/plans` and `/api/plans/:id/lock`. It uses the existing run review and budget approval flow. Creating or locking a draft never freezes credits. The fixed function is limited to one uploaded sequence, 100,000 IUPAC bases, 16 enzymes and a 30-second wall deadline; its plan requests one CPU and 512 MB. This is a fixed-function boundary, not an arbitrary Python sandbox.

Set `BIOGENIUS_BIOMNI_TOOL_PYTHON` to the interpreter containing `requirements-reviewed.txt`. Without it, execution fails and refunds. Set `BIOGENIUS_ARTIFACT_ROOT` to a private absolute persistent directory shared by the application and worker. The default is `.data/agent-artifacts` under the current working directory. The application and worker must share both that store and the existing `blobs` upload store. A multi-host object-store transport is not implemented by this local replay.

The checked-in upstream source and its Apache-2.0 license remain intact. Each execution checks its complete normalized source SHA against `SOURCE.lock.json` before extracting the unchanged fixed function. The JSON result records the source SHA, function AST hash, actual Biopython version and uploaded file digest. Biopython's returned cut coordinates are preserved exactly.

## Review of the next independent batch

At the reviewed snapshot, #180–183 add contract modules; none alone demonstrates actual A1, scheduler execution, reference availability or rendered UI parity. #181 has a reproducible blocking callback-authentication flaw: its signature covers only `externalId` and `seq`, so changing a signed `running` callback to `completed` is still accepted. It also implements a secret-prefix SHA-256 while describing HMAC. The callback body, state and execution identity must be authenticated with actual HMAC before this helper is adopted. These independent implementation worktrees were not overwritten by this integration.

The subsequent #184–186 were also checked. Reproductions were posted on their PRs: #184 marks a replay reproducible without a comparison result; #185 accepts NaN and corrupts wallet balances; #186 accepts a nonexistent GPU SKU and an empty artifact reference as evidence. Those pure contracts are deliberately not used as runtime authority by this repair.

## Local validation, 2026-10-22

- Four real-chain integration tests pass: upload/draft/lock/approval/Python/download/ledger; scientific acknowledgements and changed input; artifact loss plus cancellation after confirmed child exit; Go-only identity resolution across all eight runtime route operations. Only the Go identity endpoint is simulated in the identity-specific test. It does not establish control-plane wallet execution or remote deployment.
- The final route, artifact and recovery regression batch passes 28 tests. Separate gate/resource/runtime/scientific batches pass 72 and 62 tests; the resource retrieval suite passes 10 and the draft/revise suite passes 13. Batches overlap and these numbers must not be summed as unique tests.
- Python RPC tests pass 11 tests and additive migrations pass 5 tests. The installed dependencies report Biopython 1.88 (Python >=3.10) and NumPy 2.5.4 (Python >=3.12).
- CI runs the real Python test as required, without skipping missing dependencies. Fresh Linux installation, browser rendering and production deployment require separate evidence.
