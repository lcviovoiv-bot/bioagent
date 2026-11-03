# A1 v2 model bridge: bounded implementation contract

Status: independent design review; implementation may start only within the conditions below. No production activation, provider call, credential/ACL change, data migration, wallet movement or deployment is authorized by this document. BioAgent / 智生云算 branding and existing prices remain unchanged.

## Decision and present blockers

Use the existing Python ModelLedger as the only model quota/cost ledger. Node provides frozen policy, current authority and one-use effect admissions. Node must not introduce a second monetary reservation, cost total or balance. Controller/A1 receives only purpose-bound private IPC capabilities; provider key, Node service bearer and ModelLedger bearer stay in trusted guardian custody.

The source currently cannot run this chain:

- `a1_control_main.execute()` explicitly refuses guardian-v2. `configure_guardian_controller_agent()` has no production caller.
- Upstream `A1.__init__` calls its module-level `get_llm` at line 197. `configure()` calls `self.llm.invoke` at line 1390; `go()` at line 1759 drives that real graph. A Python execution block reaches the module's `run_with_timeout(run_python_repl, ...)` at line 1517. An isolated helper is not this chain.
- `guardianProjection()` returns execution policy but not the frozen model-policy JSON. A model-policy digest does not supply approved rates/context.
- Worker currently requires the legacy broker registration receipt before dispatch. Registering the new ledger only after guardian bootstrap without changing that ordering creates a startup cycle.
- `ModelLedger.issue_control_approval` is usable real issuance code, but repository callers found are tests. There is no discovered production registration/capability-delivery caller to reuse. Legacy `create_broker_llm` gives a broker bearer to the controller and is forbidden on v2.
- `GuardianModelSender` uses the older GuardianBinding and an injectable live_authorizer. It is not wired to current Node holder/generation authority or the controller socket.
- `ModelBroker._parse_request` rebuilds provider bytes and can apply thinking/profile temperature. Hashing only incoming bytes before this transformation does not bind the actual provider send.
- `close_run_controller` rolls back while reserved calls exist; it does not provide the required pre-drain persistent reserve seal. Revocation deletes recoverable control issuance, so revocation alone also leaves a restart/finalization design gap.

These are P1 implementation prerequisites, not permission to loosen current gates.

## Concrete ownership

Root / Node owner exclusively owns:

- New `src/lib/agent/runtime/a1-model-admission.ts`: bootstrap/register/admit/report validation and immutable authority metadata; reuse the existing grant writer transaction and principal authentication.
- New explicit SQL `prisma/sql/20261102_a1_model_admission.sql`: metadata tables below, CHECKs, immutable identity/no-delete/no-replace triggers, exact schema readiness. No request-time DDL or implicit old-table migration.
- `a1-grant-service.ts` or a narrowly factored common service boundary, and four thin routes under `src/app/api/internal/a1/grants/[dispatchId]/{model-bootstrap,model-register,model-admit,model-report}/route.ts`.
- `worker.ts`: replace the legacy registration prerequisite only for server-selected authorized-v2 with the causal bootstrap/register/admit protocol below. Legacy reviewed-v1 retains its existing gate. No environment-based authorization fallback.
- Any shared closing/seal authority module; every model route consults that same durable gate. Root owns eventual verified-terminal/monitor integration.
- Real Prisma route, worker and cross-language contract tests; explicit workflow changes receive separate review.

Guardian / Python owner exclusively owns:

- `a1_node_grant_client.py` strict clients for the four routes; no bearer enters RPC/controller/payload.
- `a1_guardian_launcher.py`: model bootstrap, local registration, purpose capabilities, local model journal/seal, dispatch integration and lifecycle. Reuse the current trusted private directories, UID IPC and independent control channel.
- `a1_guardian_model_sender.py`: replace old binding/mock authorizer usage with current authenticated projection and real Node admission. Do not leave a new path alongside an enabled legacy fallback.
- New `a1_guardian_model_client.py`: LangChain BaseChatModel-compatible IPC proxy for actual A1; no OpenAI/DeepSeek SDK, HTTP endpoint, provider token or ledger bearer in the controller.
- `a1_control_main.py` and, only where needed, `a1_control_adapter.py` / `a1_guardian_execution_session.py`: reachable execute-v2 branch and real upstream constructor/go/callback wiring.
- `ledgered_model_broker.py`, `model_broker.py`: a narrow prepared-request/final-send seam; preserve existing legacy behavior outside v2. Existing ledger reserve/finalize remains authoritative.
- `model_ledger.py`: narrow reserve-seal and persistent ledger-identity support, plus protected read-only reconciliation access if required. No parallel quota store.
- A dedicated local controller-supervisor entry point / deployment recipe if no real existing one can satisfy distinct UID + private-FD delivery. It must be an actual caller, not another unattached function.
- Focused model-client, registration, broker, transport, seal and real upstream-chain tests.

Go owner does not edit Node/Python model bridge files. Go funding isolation remains a separately reviewed prerequisite.

## Startup and registration: remove the cycle without granting model access

1. A new run already has immutable funding origin, approved content and frozen model policy. Production funding authority must be verified; fixture epochs cannot activate this branch.
2. Node v2 worker verifies the frozen policy and obtains the existing dispatch grant/envelope under its live lease. It may send bootstrap-only work before a model ledger registration exists. This authorization permits initialization, not provider I/O. Existing model receipt bypass is never a general bypass: all actual model sends require the new registered binding plus model-admit.
3. Guardian performs its own authenticated Node bootstrap. A new `model-bootstrap` operation under the same run writer lock verifies current principal, full holder, bootstrap generations, request/content digests, frozen policy, funding and no seal/close. It returns the exact server-read `AgentModelApproval.policyJson/policyHash`, public binding and fresh bounded lease. It records initialization as a potential obligation in the phase protocol. No caller-supplied policy, rate or context values establish authority.
4. Guardian parses strict model policy; its hash equals the manifest modelPolicyDigest. Require payer=platform and exact model/rateVersion/input+output rates/maxCost/maxRequests/maxPrompt/maxCompletion/promptValidatorId/validUntil. Match the provider's fixed private configuration and an operator-verified ContextLimit registry; `contextSource` text by itself is not verification.
5. Guardian acquires the exclusive existing ledger broker lease before startup recovery. It invokes `issue_control_approval` with the exact Approval/RateCard derived from the Node snapshot, including approved_content_digest. The returned bearer is kept only in the private guardian process/database. Issuance is idempotent only for the exact immutable approval; mismatch, revoked issuance, unknown history or another live broker refuses.
6. Persist a stable ledgerInstanceId and schema identity in protected ledger backing. Node pins this instance and exact registration digest once through `model-register`; a replaced/empty ledger at the same path cannot reset budget. Legacy populated ledgers without identity require explicit audited migration; do not invent clean history.
7. `model-register` authenticates the same service principal/live holder and freezes `{ledgerInstanceId, registrationDigest, modelPolicyHash, approvedContentDigest, contextRegistryDigest, providerProfileDigest}` for the run/revision and current bootstrap. It accepts no capability, key or user amount. A Node reference alone is not later billing proof; terminal verification must read authenticated complete ledger backing.
8. Only after actual local registration plus Node acknowledgement and the existing trusted payload-ready/start observation does the trusted supervisor release the controller start gate/private descriptor. Model-admit pins that same exact daemon/container through A1StartedEffect; this initial slice does not support pre-container model calls. A lost register acknowledgement is reconcile-only; never issue another ledger/file/capability to reset the run.

Existing ModelLedger has one immutable approval per run. A different revision is rejected; do not create a per-attempt ledger or silently reset counters. General revision migration requires its own reviewed protocol. The first slice can serialize work under the existing exclusive ledger owner; scheduler behavior must make that limit explicit rather than claim concurrent guardian support.

## Controller custody and reachable real A1 branch

The real trusted supervisor supplies a versioned private pipe descriptor, not plan JSON/env/argv credentials. The descriptor carries separate random 32-byte exec/model IPC capabilities, exact run/revision/request/holder binding digest, guardian socket/UID and a non-secret frozen model identity. It is consumed once before agent construction; only the controller UID can connect. Ordinary RPC never obtains these capabilities or a source/model completion entry point. No Node, ledger, provider, registration-controller or cancellation-service bearer is delivered to A1.

The current nonroot guardian cannot simply setuid into a new controller UID. The implementation must identify the actual trusted local supervisor that launches both roles and creates inherited pipes. A narrowly configured container bootstrap/supervisor may do this using existing Docker/Linux resources; it is trusted provisioning code, not payload code. Verify UID/GID/supplementary groups, capabilities, daemon/secret ACLs and network namespaces. Root privilege inside this trusted bootstrap is not evidence that the later controller is isolated. No new Windows administrator, KMS or cloud service is needed.

`execute(request)` must select an explicit v2 branch with no legacy fallback:

1. Validate supervisor-only request and private descriptor; clear environment and deny .env/provider/tracing configuration; verify complete SOURCE.lock immediately before import from readonly source/runtime.
2. Import the actual locked `biomni.agent.a1` module. Construct the IPC BaseChatModel proxy. Bind that module's `get_llm` before `A1(...)`, never after construction. Its factory ignores caller routing args and returns only the bound proxy. Use non-secret constructor placeholders and `expected_data_lake_files=[]`, `use_tool_retriever=False`, commercial mode and a verified available-tool catalog; do not download S3 resources.
3. Construct actual A1. Call the real `configure_guardian_controller_agent` through this branch to install all original Python/R/Bash/run_with_timeout chokepoints against the holder's GuardianExecutionSession. Disable parent custom-function injection. Reconfigure the real graph after approved catalog/know-how limits, as current controlled runner already does.
4. Call actual `agent.go(approved_goal + verified input/output hints)`. Its real graph invokes proxy.invoke; model `<execute>` responses flow through the existing original A1 parsing and patched callback to guardian exec admission and the real payload frame. No parent/local Python fallback. Source hashing starts at the exact callback string handed over by upstream; do not falsely call it the unmodified model-text substring because upstream strips R/Bash markers itself.
5. Return only bounded observed result metadata to guardian. A1 `<solution>` text or process return is not trusted cleanup, usage or settlement proof. Model bridge completion leaves final financial completion to the sealed terminal protocol.

The proxy implements only the BaseChatModel surface required by this configured go path: `_generate` / invoke returning ChatResult/AIMessage with bounded text and validated usage. Stop args are either explicitly supported in the allowlisted prepared format or handled by documented local result processing; never silently forwarded as unsupported provider fields. No streaming, bind_tools, structured-output route, attachments or arbitrary SDK methods in the initial slice. Unexpected options fail closed before admission. Disable self-critic/formatting features unless their actual model calls are exercised through the same proxy. No callbacks/telemetry can emit prompts or capabilities to arbitrary endpoints.

## One model invocation: immutable bytes and one use

The controller keeps only a private, durable logical invocation journal. A new logical invoke gets a fresh invocationId; reconnecting the same invoke preserves its ID and exact body digest. A controller cannot select Node sequence, operationId, endpoint, ledger capability, model/rates, or holder. Guardian maps invocationId to a durable model sequence and server-generated requestId/operationId. Unknown poisons the model session and blocks new IDs; asking for another invocation cannot escape ambiguity.

1. Guardian strictly parses a bounded OpenAI-compatible body; only system/user/assistant string messages, frozen model, fixed completion bound, approved sampling and stream=false. Reject duplicate/escaped aliases, bool-as-int, nonfinite numbers, extra fields, URLs/headers and tool calls.
2. Prepare provider bytes once using ModelBroker's allowlist parser and a pinned profile. Capture both inputBodySha256 and providerBodySha256, profile digest and exact effective completion limit. Prompt validator hashes the same final provider bytes. Do not re-read environment, reserialize or replace bytes after admission. Provider response model must equal the approved model or an explicitly frozen verified alias, not merely any member of a broad allowed_models list.
3. A trusted ContextLimit/validator tied to frozen contextSource/promptValidatorId produces the reservation bound. Reuse `ContextLimit.validator`; it reserves the verified input window, not len(text)/4. Unsupported context/model or insufficient cost ceiling refuses. This is a conservative quote, not actual charge.
4. Local allocation persists the identity/hash metadata before Node. Node `model-admit`, under the run writer transaction, revalidates principal/holder/generations/current lease+funding, registration, unchanged policy and validUntil, durable seal and sequence. Node stores only effect identity/state, never quotes/monetary reservations. Exact repeat returns reconcile; a different body/ID for the slot rejects. No new sequence follows an admitted/unknown predecessor.
5. Admission lifetime is at most 2 seconds and bounded by holder/Node lease, approved wall deadline and policy expiry. Guardian then calls the existing ModelLedger.reserve exactly once for the exact request ID/final-byte digest; reserve remains before any provider request byte. Recheck the admission after reserve. A slow reserve or expired permit cannot send and remains an unresolved reservation unless a separately proven never-sent transition exists. Do not auto-release by timeout.
6. Consume the local final-send journal transition once. A trusted fixed-destination provider sender checks exact command/byte hash, current local lease/deny state, generation and permit at each actual nonblocking HTTP request write, including headers. DNS/connect/TLS waits occur outside the final gate and have whole-operation bounds. Reuse the reviewed lock-order principle; do not use unmodified urllib or a mock callback as this boundary. Local stop and final writes serialize, but Node revocation and remote I/O are not a distributed atomic transaction. Already admitted/sending obligations remain visible across seal.
7. The sole provider destination remains the existing ModelBroker fixed HTTPS endpoint and verified TLS profile. No payload URL, process proxy, redirect, automatic reconnect/retry, SDK retry or endpoint fallback. A supervisor deadline must prevent a stalled DNS/SDK thread from later starting a provider request after the caller timed out. A bounded trusted sender process/control channel is acceptable; its IPC never goes to A1 and it owns no authority to create ledger reservations itself.
8. Valid bounded response with required prompt/completion usage goes through existing ModelLedger.finalize. Usage overrun stays blocked/recorded; no truncation or clipping into the approved ceiling. Missing usage, transport loss, crash, cancellation ambiguity or oversized result leaves existing reservation unknown/held and prevents a new model request.
9. After ledger finalize, guardian sends `model-report` containing only exact request/sequence/hash binding, ledger instance/record digest, response hash and settled/unknown observation. Node report is an observation, not monetary finalization. A report timeout never triggers provider resend. Model-body/response delivery caps must fit the existing 64KiB IPC envelope, sender limit and journal limit; reject oversized configuration before sending, with common explicit byte limits.
10. Exact settled delivery recovery may read an already persisted response only after matching all immutable binding/hashes. It must use a read-only ledger observation path and must not re-enter reserve/complete/provider. Unknown/reserved/overrun has no response replay or new operation fallback. Existing `_idempotent_cached`/revocation behavior must be tested rather than assumed sufficient.

## Durable Node metadata contract

`A1ModelRegistration`: immutable run/revision/dispatch/full holder/generation owner binding, ledgerInstanceId, policy/registration/context/profile digests, verifiedAt. It records trusted authority references, no money. Before first model-admit, bind the current trusted start observation's exact daemon/container; reuse of another container or pre-start report rejects.

`A1ModelAdmission`: immutable binding plus modelSequence, invocationId/requestId/operationId, inputBodySha256/providerBodySha256, effectiveCompletionLimit, modelPolicyHash, registrationDigest, admittedAt/deadline; state admitted/settled/unknown and an immutable exact observation reference. Unique operation/request and `(dispatchId, modelSequence)`. Safe integer/BIGINT constraints, explicit non-NULL hex evidence, no-delete/no-replace and one-way transitions. Same-writer replay conflict checks. No caller-supplied amount or financial ledger columns.

Unknown is sticky. Invalid authority paths that downgrade a grant must commit a sentinel, then return refusal outside the transaction; do not throw away the downgrade. Read fresh time after awaited policy/model/backing reads. Reports after authority expiry may be recorded only through a separate authenticated observation/reconciler path that cannot authorize sends; never renew or resurrect the worker to report usage.

## Seal, drain and close

1. Root commits the common Node closing seal under the run lock and fixes model/exec admission high-water. Every new grant/model-admit/exec-admit consults it. This stops new Node authorization, not already sent provider work.
2. Guardian serializes local deny with model allocation/final write and durably seals ModelLedger against new reservations. Add a narrow `seal_new_reservations_controller` using the existing closed_runs backing without demanding all reservations be settled first. Preserve current quote holds, issuance/reconciliation custody and immutable rates. An unreachable guardian/ledger means pending, not a successful seal.
3. Existing reserved/sending calls may finish late; retain authentic usage/finalization after seal. Do not use `revoke_capability_controller` plus deletion of control_issuance as the sole restart strategy. Existing close_run_controller alone is insufficient because it refuses reserved calls before writing a barrier.
4. After actual model sender drain and authoritative reconciliation, final ledger close/usage snapshot covers every request through the fixed high-water. Unknown/overrun/missing usage prevents reconciliationReady and financial completion. Never synthesize provider-invoice certainty from conservative RateCard totals.
5. Root final terminal writer rechecks immutable seal, generations, all ledger/exec observations, funding and actual cleanup/custody before terminal/evidence/intent. `payer=platform` model cost does not automatically become a user bill. Existing money.ts rates and external currency presentation rules remain unchanged.

## Verification required before behavior is declared complete

No paid provider invocation is authorized. Use the real Node routes/Prisma and real ModelLedger with a fixed local provider transport fixture for contract tests; label these as fixtures. Separately exercise actual cached Linux controller/payload and the actual locked A1 import/constructor/go graph. A mocked Agent, injected helper call or mocked reserve is insufficient for the integrated chain.

- Exact frozen policy/rate/context registration, ledger identity reset/revision mismatch rejection, lost registration ACK, restart and exclusive broker ownership.
- Route auth, duplicate JSON, changed holder/generation/policy/hash, sequence race, same-slot replay, stale policy validUntil and slow policy/reserve crossing lease/permit expiry; no provider write on denial.
- Source bytes prepared once; thinking/temperature/profile changes after prepare cannot alter sent bytes. Validator/reserve/admit/final transport digests match the exact bytes. Wrong response model/missing usage becomes held unknown.
- Crash after every allocation/admit/reserve/send/finalize/report boundary; unknown never retries provider or resets count. Cached settled read cannot invoke reserve/provider again.
- Seal vs reserve/final write/late response, independent stop while sender blocked, close while reserved/unknown, controller restart after capability revocation, no ledger reset on a new guardian process.
- Actual pinned upstream `get_llm -> A1 -> configure -> go -> proxy -> real Node -> actual ledger -> provider fixture -> exec callback -> real guardian/payload -> proxy -> solution`. Trap upstream originals, legacy broker and network SDK constructors; assert zero fallback and exactly expected request counts/usage/exec slots.
- Source lock: complete file set and normalized hashes, readonly custody and dependency/runtime manifest, isolated Python flags, no .env/.pth/sitecustomize/tracing/default provider import path. Existing `requirements-reviewed.txt` covers only fixed Biopython/NumPy tooling, not full A1. Pin and inventory the real controller's pandas, python-dotenv, langchain-core/langgraph/Pydantic and transitive imports from actual cached environment; do not invent versions or install/download during this review. Controller and payload runtimes have separate manifests.
- Controller UID cannot read provider/Node/ledger files or reach daemon/provider endpoints directly. Actual OS groups/ACL/capabilities/namespaces and private-FD recipients must be measured, not inferred from mock UID tests.

Production acceptance remains blocked on verified production funding isolation, actual runtime/dependencies/source custody, provider integration authorization/evidence, and the separately reviewed cleanup/usage/terminal producer. A free fixture response is never reported as a real provider run. This design permits bounded code implementation after owner agreement; it does not approve enabling any of those production gates.
