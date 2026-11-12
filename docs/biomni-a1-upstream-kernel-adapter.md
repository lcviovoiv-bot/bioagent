# Upstream Biomni A1 kernel adapter

Status: the adapter, server, and TypeScript transport described below are on
main. `strictA1Transport()` selects the explicitly enabled upstream kernel
first, then the TS loop when `BIOGENIUS_AGENT_PROTOCOL=biomni-a1`, and defaults
to `"off"` (`src/lib/agent/biomni/a1-turn.ts`). `deploy/a1-kernel/README.md`
records the formal unit as an uninstalled draft. This note began as a
prototype on `feat/biomni-a1-kernel-20261105`.

## Production status (2026-11-12)

`BIOGENIUS_A1_KERNEL=upstream` is a supported production transport, not a
prototype. The path is `engine.ts` -> `runStrictA1Turn` -> `runKernelA1Turn`
(`a1-kernel-transport.ts`) -> `a1_kernel_server.py` -> `a1_kernel_adapter.py`
-> upstream `A1`, with generated code executed by the worker over
`/v1/chat/a1/exec`. It fails closed when the URL or token is missing.

Evidence that gates it:

* `tests/fixtures/a1-kernel-parity.json` records one set of scripted responses
  and the exact `[type, round]` event order for the upstream kernel and for the
  local TypeScript loop. `test_a1_kernel_parity.py` runs the real upstream graph
  against it. `tests/a1-kernel-parity.test.ts` runs the local loop against it.
  Four cases agree exactly. Two differ and the fixture says why: the loop
  streams untagged text as a `thinking` event before `parse_error`, and the
  loop stops after two consecutive protocol errors where upstream allows three.
* `test_a1_kernel_runtimes.py` drives the real upstream execute node with
  `#!BASH`, `# Bash script`, `#!CLI`, `#!R` and `# R code` and asserts the
  runtime and stripped body each executor receives. It then runs the same turns
  through the real chat HTTP handler, `ChatSessions` and the sandbox payload.
* `ci-linux` installs `requirements-a1-kernel.txt` into a fresh venv and runs the
  adapter, server, parity and runtimes suites against the real upstream source.

Still draft: the formal systemd unit under `deploy/a1-kernel/` is not installed
by this repository, and `TurnStore` is in memory.

## The gap

Strict chat currently runs a TypeScript reimplementation of the Biomni A1 loop
(src/lib/agent/biomni/a1-loop.ts and a1-turn.ts). That loop parses the XML
protocol and calls the worker sandbox itself; it does not execute upstream
biomni/agent/a1.py. The worker side is also a bridge, not a kernel:
a1_chat_server.py exposes POST /v1/chat/a1/exec and owns persistent
A1SandboxSession objects, but the turn policy lives in TypeScript.

## What this prototype proves

The new adapter (services/biomni-worker/a1_kernel_adapter.py) runs a real
upstream A1 turn:

* It imports the pinned upstream module and constructs a real
  biomni.agent.a1.A1 instance. A1.configure builds the real LangGraph
  generate -> execute graph, system prompt and XML parser.
* A scripted fake chat model supplies the model responses. No provider
  credentials or network model calls are involved.
* Every <execute> block goes through the injected executor. The production
  shape is HttpChatSandboxExecutor, which posts the existing worker contract
  {sessionId, language, code, timeoutSeconds} to POST /v1/chat/a1/exec and
  reads {status: completed, text}. Tests use a real child-process executor so
  the observation contains actual stdout.
* The returned event list is ordered: think, execute, observation, think, ...
  solution. A malformed response produces parse_error and upstream's exact
  correction prompt.

Both sides are flag-gated. The Python worker module is not imported by
a1_chat_server.py; the TypeScript selector is default-off. With both
BIOGENIUS_A1_KERNEL and BIOGENIUS_AGENT_PROTOCOL unset, the existing native
dialogue is unchanged.

## Files

* services/biomni-worker/a1_kernel_adapter.py
  - KernelDisabledError / upstream_kernel_enabled (BIOGENIUS_A1_KERNEL)
  - ScriptedChatModel (duck-typed .invoke)
  - SubprocessPythonExecutor (local demo/test executor)
  - HttpChatSandboxExecutor (existing worker contract)
  - run_turn(...) -> KernelTurnResult with events, executions, llmTrace,
    graphNodes, upstreamModule, planApproval flags
  - CLI: python a1_kernel_adapter.py --query ... --responses ... --enable-upstream-kernel
* services/biomni-worker/test_a1_kernel_adapter.py
  - nine adapter proof tests (see Test commands)
* services/biomni-worker/a1_kernel_contract.py
  - A1StreamEvent mapping, SSE framing, request validation and TurnRecord shape
* services/biomni-worker/a1_kernel_server.py
  - local HTTP/SSE turn route with cancellation, timeout, history and in-memory store
* services/biomni-worker/test_a1_kernel_server.py
  - contract, normal-path, cancellation, timeout, auth and disabled-route tests
* services/biomni-worker/requirements-a1-kernel.txt
  - exact Python packages for the kernel; ci-linux installs it into a fresh venv
* src/lib/agent/biomni/a1-kernel-transport.ts
  - SSE client, flag/config resolution, AbortSignal cancellation and timeout
* src/lib/agent/biomni/a1-turn.ts
  - strictA1Transport selection and kernel result mapping (default off)
* src/lib/agent/engine.ts
  - selects runStrictA1Turn for the kernel transport without requiring the loop worker
* tests/a1-kernel-transport.test.ts
  - fake kernel server + fake loop worker; mapping, cancellation, timeout, errors
* scripts/a1-kernel-live-smoke.ts
  - live normal/cancel/timeout smoke against a running a1_kernel_server.py
* docs/biomni-a1-upstream-kernel-adapter.md (this file)

## How the adapter hooks the upstream execute node

Upstream a1.py defines generate() and execute() as closures inside
A1.configure(). The execute closure calls

    result = run_with_timeout(run_python_repl, [code], timeout=timeout)

for Python, and the equivalent run_r_code / run_bash_script for R and Bash.
The adapter temporarily replaces the module-level a1.run_with_timeout name
with a callback that:

1. maps the wrapped function to python / r / bash;
2. emits an execute event carrying the exact code and the handler name;
3. calls the injected executor;
4. returns the observed text, which upstream then wraps in
   <observation>...</observation>, applies its own 10 kB truncation, and
   appends to graph state.

This keeps upstream's parser, routing and execute handler in charge. The
adapter never re-parses code, never drafts a plan, never requests approval and
never freezes credits.

## Flag and CLI

Flag: BIOGENIUS_A1_KERNEL=upstream (also 1/true/biomni-a1-upstream), or the
CLI --enable-upstream-kernel. With the flag off, run_turn raises
KernelDisabledError and the CLI exits 2.

Local CLI demo with a real child-process execution:

    .venv-a1\Scripts\python.exe services/biomni-worker/a1_kernel_adapter.py ^
      --enable-upstream-kernel ^
      --query "What is 6 * 7?" ^
      --executor subprocess ^
      --responses "[\"<think>Compute.</think><execute>print(6 * 7)</execute>\",\"<think>Done.</think><solution>42</solution>\"]"

The --responses value is a JSON array of assistant strings, for example:

    [
      "<think>Compute.</think><execute>print(6 * 7)</execute>",
      "<think>Done.</think><solution>42</solution>"
    ]

Against the real worker sandbox instead:

    ... --executor http --http-url http://127.0.0.1:18792 --http-token <token> --session-id demo-1

The worker must be the strict chat bridge with POST /v1/chat/a1/exec enabled;
the token is the service bearer token, never a browser credential.

## Proof matrix (proven vs missing)

PROVEN by tests:
* Upstream module/class/graph are used, not a stub: upstreamModule points into
  upstream/biomni; graph nodes contain generate and execute.
* Upstream parser is used: an untagged response receives upstream's exact
  correction HumanMessage before the next model call; an unclosed <execute>
  tag is closed and executed.
* Upstream execute handler is used: a 10,050-character result is truncated at
  10,000 characters with upstream's exact prefix (the TS loop uses 100,000).
* Execute receives the code and returns a real observation: print(6 * 7)
  produces "42" in the observation event and in the final answer.
* Existing worker contract: the HTTP executor posts the same JSON body and
  bearer header as a1-worker-executor.ts and consumes {status, text}.
* No plan/approval: no plan/approval modules are imported, no such graph nodes
  or events exist, and no plan/approval files appear under the work dir.
* The flag is off by default.
* The local SSE route streams the existing A1StreamEvent shape (thinking,
  execute, observation, solution, parse_error), persists a turn record with
  history, and maps DELETE/timeout to turn_cancelled/turn_timeout.
* History is seeded before the current query and is not replayed as events.
* The TypeScript kernel path is selected only when BIOGENIUS_A1_KERNEL is set;
  it maps SSE a1/reply/done/error to A1Event + StrictA1TurnResult, ignores the
  loop worker, and is default-off.
* AbortSignal -> DELETE, client deadline -> a1_kernel_timeout, server
  turn_timeout -> retryable error, turn_cancelled -> aborted error.

NOT proven / missing:
* No app-route/UI changes: engine.ts selects the transport, but no Next.js
  integration test or browser rendering pass was run in this worktree.
* The TypeScript kernel path is tested against a fake SSE server, not against a
  live Python a1_kernel_server.py process.
* Persistence is in-memory only; there is no database row, replay store or
  multi-process coordination.
* Cancellation is cooperative. A synchronous executor that ignores its own
  timeout can hold a turn until the worker returns.
* Concurrent turns share the process stdout redirect used to silence upstream
  prints; the route is tested with one real turn at a time. A production
  adapter should replace this with a per-turn logger or a subprocess.
* The model is scripted; no provider LLM path (get_llm / chat model) has been
  exercised inside upstream A1.
* No bwrap/cgroup end-to-end run: the HTTP executor is tested against a fake
  server with the worker's exact contract, not the real sandbox session.
* R and Bash are mapped to the right executor language, but not integration
  tested.
* Windows-only harness shim: builtins.open is forced to UTF-8 while upstream
  KnowHowLoader reads markdown. Linux does not need it.
* The pinned upstream source is untracked in this repo. It must be present at
  upstream/biomni (as in the strict worktree); tests skip if it is absent.
* Dependencies are installed only in the local .venv-a1; production packaging
  is not changed.

## Minimal turn/SSE contract (prototype, flag-gated)

Files:

* services/biomni-worker/a1_kernel_contract.py - pure validation, adapter event
  to A1StreamEvent mapping, SSE framing, and the TurnRecord persistence shape.
* services/biomni-worker/a1_kernel_server.py - local HTTP/SSE route with
  cancellation, timeout, history and an in-memory TurnStore.
* services/biomni-worker/test_a1_kernel_server.py - contract, normal-path,
  cancellation, timeout, auth and disabled-route tests.

Routes (bearer token required except /healthz):

    POST   /v1/chat/a1/kernel/turn
           body {conversationId, query, history?, turnId?, timeoutSeconds?}
    GET    /v1/chat/a1/kernel/turn/{id}
    DELETE /v1/chat/a1/kernel/turn/{id}
    GET    /healthz

The POST response is SSE with the event names the existing browser client
already parses:

    event: a1    data {type:"thinking"|"execute"|"observation"|"solution"|"parse_error", round, ...}
    event: reply data {reply}
    event: done  data {conversationId, mode:"biomni-a1-kernel", turnId, rounds, reply}
    event: error data {code, message, retryable}

The mapping is deliberate: the upstream kernel emits think, the browser
contract calls it thinking, and execute carries code while the other blocks
carry text. The server does not invent a second event shape.

Cancellation and timeout:

* POST turns have turnId (generated when omitted) and timeoutSeconds
  (1..3600). A timer sets a cooperative cancel event at the deadline.
* DELETE /v1/chat/a1/kernel/turn/{id} sets the same event.
* The adapter checks the event before the model call, before execute, after
  execute and between graph steps; it raises KernelCancelledError.
* The stream ends with event:error code turn_cancelled or turn_timeout, and the
  persisted record becomes status cancelled or timeout.
* A broken client socket also cancels the turn and is recorded as cancelled.

History and persistence shape:

* history is [{role:"user"|"assistant", content:string}] and is seeded before
  the current query in the upstream A1 graph (proved by the adapter test that
  inspects the fake model's message count).
* The in-memory TurnStore record is the shape a DB row would use:
  turnId, conversationId, query, history, status, events, reply, error, rounds,
  createdAt, updatedAt, mode. GET returns it. It is not a database and it is
  not production persistence.
* The default local runner is a scripted model plus an injected executor.
  Production must replace it with the provider LLM and the existing worker
  HTTP executor; the route and SSE contract do not change.

## Run the local route

    $env:BIOGENIUS_A1_KERNEL = "upstream"
    $env:BIOMNI_CHAT_A1_TOKEN = "<at least 32 characters>"
    $env:BIOGENIUS_A1_KERNEL_RESPONSES_FILE = "C:\path\responses.json"
    $env:BIOGENIUS_A1_KERNEL_EXECUTOR = "subprocess"   # or "http" + BIOGENIUS_A1_KERNEL_HTTP_URL
    .venv-a1\Scripts\python.exe services\biomni-worker\a1_kernel_server.py --port 18793

responses.json is a JSON array of scripted assistant strings, for example
["<think>Compute.</think><execute>print(6 * 7)</execute>",
 "<think>Done.</think><solution>42</solution>"].

    curl -N -X POST http://127.0.0.1:18793/v1/chat/a1/kernel/turn ^
      -H "Authorization: Bearer <token>" -H "Content-Type: application/json" ^
      -d "{\"conversationId\":\"demo\",\"query\":\"What is 6 * 7?\",\"turnId\":\"demo-1\"}"

The stream is event:a1 frames followed by event:reply and event:done. A second
request to DELETE /v1/chat/a1/kernel/turn/demo-1 cancels a running turn.

## Test commands

From E:\BioGenius-a1-kernel-20261105:

    py -3 -m venv .venv-a1
    .venv-a1\Scripts\python.exe -m pip install langgraph langchain-openai pandas python-dotenv requests tqdm
    Copy-Item E:\BioGenius-a1-strict-20261105\upstream\biomni upstream\biomni -Recurse

    $env:PYTHONIOENCODING = "utf-8"
    Set-Location services\biomni-worker
    ..\..\.venv-a1\Scripts\python.exe -m unittest test_a1_kernel_adapter test_a1_kernel_server -v

Expected: 9 adapter tests (including history and pre-cancelled turn) and 7
server/contract tests, all pass. On this Windows host the first import can take
a few minutes because of real-time scanning of the fresh venv; later runs are
faster.

TypeScript transport/selection tests:

    Set-Location E:\BioGenius-a1-kernel-20261105
    .\node_modules\.bin\tsx.cmd --test --test-concurrency=1 tests/a1-kernel-transport.test.ts tests/a1-turn.test.ts tests/a1-e2e-harness.test.ts

Expected: 15 tests, all pass (8 kernel transport + 4 strict turn + 3 e2e).

## Live smoke (local Windows process, 2026-11-05)

Two real a1_kernel_server.py processes were started with the C-drive prototype
venv: port 18794 with a fast scripted response, port 18795 with a slow
(4-second) execute. Both ran with BIOGENIUS_A1_KERNEL=upstream,
BIOGENIUS_A1_KERNEL_EXECUTOR=subprocess, a 32+ char bearer token and a
scripted responses JSON file.

    # normal: real POST through runStrictA1Turn / runKernelA1Turn
    {"mode":"normal","turnId":"live-normal-...","reply":"The answer is 42.",
     "rounds":2,"totalTokens":0,"workerCalls":0,
     "streamed":["thinking","execute","observation","thinking","solution"],
     "persistedStatus":"completed",
     "persistedEvents":["thinking","execute","observation","thinking","solution"]}

    # cancel: AbortSignal after the execute event -> transport DELETE
    {"mode":"cancel","turnId":"live-cancel-...","aborted":true,
     "errorName":"AbortError","streamed":["thinking","execute"],
     "persistedStatus":"cancelled","persistedError":"turn_cancelled"}

    # timeout: raw POST with timeoutSeconds=1 against the slow script
    {"mode":"timeout","turnId":"live-timeout-...",
     "frames":["a1","a1","error"],"errorCode":"turn_timeout",
     "persistedStatus":"timeout","persistedError":"turn_timeout"}

The server request log showed the expected POST, DELETE and GET record calls:

    kernel-a1 "POST /v1/chat/a1/kernel/turn HTTP/1.1" 200 -
    kernel-a1 "DELETE /v1/chat/a1/kernel/turn/live-cancel-... HTTP/1.1" 200 -
    kernel-a1 "GET /v1/chat/a1/kernel/turn/live-cancel-... HTTP/1.1" 200 -

The normal turn passed a fake loop executor that throws if called and a loop
model that throws if called; workerCalls stayed 0. The servers were stopped
after the run. Engine-level fixture execution was not possible in this sparse
worktree because src/lib/data/profile and other modules are not materialized.

## TypeScript selection (implemented prototype)

strictA1Transport(env) in a1-turn.ts returns:

* "kernel" when BIOGENIUS_A1_KERNEL is upstream/1/true/biomni-a1-upstream.
  Kernel wins even when BIOGENIUS_AGENT_PROTOCOL=biomni-a1.
* "loop" when only BIOGENIUS_AGENT_PROTOCOL=biomni-a1 is set.
* "off" otherwise (the existing native dialogue is unchanged).

The kernel branch of runStrictA1Turn:

* resolves URL/token/timeout via kernelA1Config from
  BIOGENIUS_A1_KERNEL_URL/TOKEN/TIMEOUT_MS, with the existing
  BIOGENIUS_A1_CHAT_URL/TOKEN/TIMEOUT_MS names as fallbacks;
* POSTs {conversationId, query, history, turnId, timeoutSeconds} to
  /v1/chat/a1/kernel/turn and parses event:a1/reply/done/error;
* forwards each event:a1 to the existing onEvent(A1Event) callback, then maps
  the final result to the same {reply, thinking, events, totalTokens, rounds}
  shape using thinkingByRound + compactA1Events;
* does not create the loop worker or call the provider; totalTokens is 0 until
  the kernel route reports real usage, and onUsage(0) is explicit.

engine.ts uses strictA1Transport() !== "off". The loop branch still requires
strictA1WorkerConfig; the kernel branch does not, because the Python worker
owns the sandbox.

Cancellation and timeout:

* AbortSignal aborts fetch and DELETEs /v1/chat/a1/kernel/turn/{turnId}.
* The client deadline produces KernelA1Error code a1_kernel_timeout,
  retryable=true, aborted=true.
* A server event:error turn_cancelled becomes KernelA1Error with aborted=true;
  turn_timeout stays retryable. The UI should treat aborted as cancellation,
  not as a failed answer.
* A stream that closes without done rejects as a1_kernel_stream_incomplete.

Enable:

    BIOGENIUS_A1_KERNEL=upstream
    BIOGENIUS_A1_KERNEL_URL=http://127.0.0.1:18793
    BIOGENIUS_A1_KERNEL_TOKEN=<at least 32 characters>
    BIOGENIUS_A1_KERNEL_TIMEOUT_MS=900000

Default is off. Unset BIOGENIUS_A1_KERNEL to roll back to the TypeScript loop
(BIOGENIUS_AGENT_PROTOCOL=biomni-a1) or native dialogue.

An explicitly selected kernel or strict-loop worker with missing connection
settings returns a configuration error before reading the project's file
inventory or contacting the upstream service. The submitted message remains
in the conversation. The upstream kernel does not report provider token usage
to the app, so a kernel turn does not produce a chat usage charge there.

## Remaining swap steps

1. Replace the prototype TurnStore with the production persistence/replay
   store and pass provider token usage back through event:done.
2. Point the kernel runner at the real provider LLM and the existing
   HttpChatSandboxExecutor instead of the scripted runner.
3. Run the engine-level parity test in a staging Next.js process: event order,
   observation text, 10 kB truncation, parse-error correction, cancellation,
   timeout, history seeding, and no-plan/no-approval assertions.
4. Keep the TypeScript loop as the rollback path until that staging pass is
   green; do not enable the flag by default.

## Why this is not a full replacement yet

A full replacement still needs the worker-side model broker, token accounting,
real SSE keep-alive/reconnect, a database-backed TurnStore, and the production
worker sandbox executor in place of the scripted runner. The prototype stops at
a tested turn/SSE contract so the remaining work is integration, not an
unvalidated rewrite.

## Live GCP prototype deployment (2026-11-05)

A separate worktree (`feat/a1-kernel-prod-20261105`, base `de99c190`)
deployed the same `a1_kernel_{adapter,contract,server}.py` files as a
**temporary delegated systemd unit** on GCP `biomni-a1`
(`a1-kernel-proto.service`, loopback `127.0.0.1:18796`, root-only bearer
token, scripted model, `subprocess` executor). The real TypeScript transport
(`runStrictA1Turn` -> `runKernelA1Turn`) was pointed at that process through an
SSH local-forward and proved `a1`/`reply`/`done`, history round-trip, DELETE
cancellation, AbortSignal cancellation, server timeout, auth/404 edges and
`workerCalls=0`; 16 host Python tests and 12 local TS tests passed on the
restarted unit. Production stayed default-off: no flag in
`/opt/biogenius/biogenius.env`, no production unit restart, no nginx/TLS
exposure, and the unit is not enabled at boot.

* Deployment, exact env, systemd and rollback:
  [docs/biomni-rebuild/a1-kernel-proto-deployment-20261105.md](biomni-rebuild/a1-kernel-proto-deployment-20261105.md)
* Raw evidence:
  [docs/biomni-rebuild/evidence/a1-kernel-proto-20261105/](biomni-rebuild/evidence/a1-kernel-proto-20261105/README.md)
