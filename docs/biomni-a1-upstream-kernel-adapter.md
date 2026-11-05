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
  - seven proof tests (see Test commands)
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

NOT proven / missing:
* Not wired into production. There is no HTTP route, SSE transport, UI event
  mapping, persistence, history replay or cancellation integration yet.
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

## Test commands

From E:\BioGenius-a1-kernel-20261105:

    py -3 -m venv .venv-a1
    .venv-a1\Scripts\python.exe -m pip install langgraph langchain-openai pandas python-dotenv requests tqdm
    Copy-Item E:\BioGenius-a1-strict-20261105\upstream\biomni upstream\biomni -Recurse

    $env:PYTHONIOENCODING = "utf-8"
    Set-Location services\biomni-worker
    ..\..\.venv-a1\Scripts\python.exe -m unittest test_a1_kernel_adapter -v

Expected: 7 tests, all pass. On this Windows host the first import can take a
few minutes because of real-time scanning of the fresh venv; later runs are
faster.

## Swap plan (if the flag graduates)

1. Package the adapter in the worker image with the pinned upstream source and
   the exact requirements file. Keep the flag default off.
2. Add a worker route POST /v1/chat/a1/turn that accepts {sessionId, query,
   history?} and streams the same ordered events. The executor stays
   A1SandboxSession; the model becomes get_llm with the existing provider
   configuration.
3. In TypeScript, add an upstream-kernel transport behind a second flag
   (BIOGENIUS_A1_KERNEL=upstream). runStrictA1Turn keeps its existing shape and
   maps worker events to the current UI thinking/execute/observation/solution
   model.
4. Run parity tests on the same prompts: event order, observation text,
   truncation, parse-error correction, cancellation, token usage, and
   no-plan/no-approval assertions.
5. Roll out to a staging worker first; keep the TS loop as the rollback path
   until the upstream path passes the release gates.

## Why this is not a full replacement yet

A full replacement needs the worker-side model broker, streaming, history,
cancellation, token accounting and the browser event contract. The prototype
deliberately stops at a runnable, tested kernel proof so the remaining work is
an integration task with a clear contract, not an unvalidated rewrite.
