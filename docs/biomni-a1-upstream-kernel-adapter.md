# Upstream Biomni A1 kernel adapter (prototype)

Status: prototype on branch feat/biomni-a1-kernel-20261105, base d3a186cb
(36fe08bb or newer). Production, main and E:\BioGenius-a1-strict-20261105 are
untouched. No deploy.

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

The adapter is flag-gated. It is not imported by a1_chat_server.py, the
TypeScript loop, or any production route. Default behaviour is unchanged.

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
* services/biomni-worker/requirements-a1-kernel-prototype.txt
  - exact Python packages used for the proof; not wired into production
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

NOT proven / missing:
* No browser transport or UI wiring: a1-turn.ts and the app routes are
  untouched. The swap plan below is the integration contract, not a production
  cutover.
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

## Swap plan for a1-turn.ts

The server already emits the exact A1StreamEvent shape, so the browser does not
need a second rendering path.

1. Add src/lib/agent/biomni/a1-kernel-transport.ts behind
   BIOGENIUS_A1_KERNEL=upstream. It POSTs to /v1/chat/a1/kernel/turn with
   {conversationId, query, history, timeoutSeconds} and parses SSE frames:
   event a1 -> onEvent(A1StreamEvent); event reply -> result reply; event done
   -> resolve; event error -> reject with code/retryable; aborted fetch ->
   DELETE /v1/chat/a1/kernel/turn/{turnId} and resolve as aborted, not as an
   error.
2. In runStrictA1Turn, branch: if the kernel flag is on, call the transport;
   otherwise keep runBiomniA1 + createA1WorkerExecutor unchanged. The returned
   {reply, thinking, events, rounds} shape stays identical; compactA1Events and
   thinkingByRound keep working because the event shape is already thinking.
3. Pass the existing history array and conversationId; persist strictTurn.events
   in the same message payload as today. The server TurnRecord fields line up
   with that payload for replay/debugging; no schema migration is needed for
   the prototype.
4. Map turn_cancelled to an abort (do not surface an error card) and
   turn_timeout to the existing retryable error path.
5. Keep the TS loop as the rollback path. Run parity tests on event order,
   observation text, 10 kB truncation, parse-error correction, cancellation,
   timeout, history seeding, and no-plan/no-approval assertions before
   enabling the flag in any shared environment.

## Why this is not a full replacement yet

A full replacement still needs the worker-side model broker, token accounting,
real SSE keep-alive/reconnect, a database-backed TurnStore, and the production
worker sandbox executor in place of the scripted runner. The prototype stops at
a tested turn/SSE contract so the remaining work is integration, not an
unvalidated rewrite.
