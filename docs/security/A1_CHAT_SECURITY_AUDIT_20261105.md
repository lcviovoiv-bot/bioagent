# A1 chat security & abuse audit — 2026-11-05

Scope: strict A1 chat path at `feat/biomni-a1-strict-20261105` (c9b42780), which is the
revision deployed to `/opt/biogenius/app/services/biomni-worker`.

Surfaces reviewed:

- `POST /api/chat/stream` (SSE `stage/thinking/a1/reply/cards/error` events)
- `services/biomni-worker/a1_chat_server.py` (auth, body, session, shutdown)
- `services/biomni-worker/a1_chat_sessions.py` (session table, owner thread)
- `services/biomni-worker/{a1_sandbox_session,sandbox_backend}.py` (bwrap + cgroup v2)
- `src/lib/agent/biomni/a1-{loop,turn,worker-executor,protocol}.ts`
- `src/lib/agent/engine.ts` (project context handed to the model)
- `src/lib/agent/loop-budget.ts` (round budget policy)

## 1. Threat model

### Assets

| Asset | Why it matters |
| --- | --- |
| `BIOMNI_CHAT_A1_TOKEN` | service credential for the loopback worker; a leak means arbitrary sandbox execution as the worker user |
| Model provider credential / quota | every A1 round is a paid call; abuse is direct cost |
| Project observations (file names, rel paths, metadata columns, FASTQ names, research answers) | tenant data embedded into the model prompt |
| Generated-code output (observations) | arbitrary bytes produced by model-written code, persisted and shown to the user |
| Host (biomni-a1) | worker runs next to production services; sandbox escape is the critical outcome |

### Actors and capabilities

| Actor | Capability |
| --- | --- |
| Authenticated BioGenius user | can start chat turns, upload/name project files, supply research answers; cannot reach the worker directly |
| Malicious project collaborator / uploader | controls file names, paths and metadata values that become "project observations" |
| Compromised or adversarial model output | fully controls `<execute>` bodies; code runs in the sandbox |
| Local host user (unprivileged) | can reach 127.0.0.1 ports; token lives in root-only env files |
| Network attacker | no route to the loopback worker (127.0.0.1 only) |

### Trust boundaries

1. Browser → Next route handler: session cookie, `requireLinkedUser`.
2. Next process → worker (127.0.0.1:18792): bearer token, JSON contract, 1 MiB body cap.
3. Worker → bwrap: mount list + cgroup v2 limits, uid mapping, `--die-with-parent`.
4. Sandbox → host: no network namespace, read-only OS/source trees, tmpfs scratch, cgroup kill.
5. Model → application: model output is untrusted (tags parsed, code executed only in the sandbox).

### Attack paths considered

- spoof or smuggle a request to the worker (auth bytes, CL/TE framing, pipelining);
- drive an unbounded loop of paid model calls / sandbox executions;
- inject instructions through project-controlled text that reaches the system prompt;
- exfiltrate project or host data through the observation channel;
- make the worker reveal internal detail through HTTP errors/headers;
- escape the sandbox (mounts, env, network, cgroup, pid/uid namespaces).

## 2. Findings

| ID | Severity | Area | Finding | Status |
| --- | --- | --- | --- | --- |
| A1 | High | Loop budget | `runBiomniA1` had no round or token ceiling at all: a model that never emits `<solution>` loops forever (each round = paid completion + sandbox exec). `BIOGENIUS_DIALOGUE_MAX_ROUNDS` was not wired into the strict path. | **Fixed** — operator ceiling wired (default remains unlimited for Biomni parity); token budget still unbounded → residual R1 |
| A2 | High | HTTP framing | The worker ignored `Transfer-Encoding` and accepted duplicate `Content-Length`. Unread body bytes were then parsed as the next request: a chunked POST returned the JSON 422 **and** an HTML 501 page on the same connection. Classic parser-disagreement/pipelining primitive. | **Fixed** — TE and duplicate CL are rejected with 422 + `Connection: close` |
| A3 | Medium | Prompt injection | Project observations (user-controlled names/paths/answers) were appended to the system prompt behind only the label "data, not instructions", unescaped. | **Fixed** — fenced `<project_observations>` JSON block, `<` escaped to `\u003c`, explicit untrusted-data rule |
| A4 | Medium | Error disclosure | `/api/chat/stream` sent raw `e.message` to the browser for every non-clarification failure (Prisma/provider/path detail reaches a user-visible surface). | **Fixed** — `redactChatError` emits `{code:"chat_turn_failed", message:"对话失败"}`; detail is logged server-side only |
| A5 | Medium | Info disclosure | `Server:` response header included `Python/3.11.18` (BaseHTTPRequestHandler appends `sys_version`). | **Fixed** — `version_string()` returns `biomni-chat-a1/1` |
| A6 | Low | Error mapping | A deeply nested JSON body raised `RecursionError`, surfacing as 503 `chat_execution_failed` (worker failure) instead of a client 422. | **Fixed** — `ValueError`/`RecursionError` map to `chat_body_invalid` |
| A7 | Low | Session contract | Session ids 115–120 chars passed validation but always failed later with 503 `a1_run_id_invalid`, because the worker prefixes `chat-` and caps run ids at 120. | **Fixed** — ids are capped at 115 (422 beyond), matching the real limit |
| A8 | Low | HTTP methods | `PUT/PATCH/OPTIONS/HEAD` return the stdlib 501 HTML error page (no auth bypass, no secret). | Open — cosmetic; interpreter version no longer leaks |
| A9 | Low | Worker authz | The bearer is service-wide; `DELETE /v1/chat/a1/session/{id}` closes any session with no per-conversation binding. | Accepted — loopback-only, single trusted client, ids are unguessable cuids |
| A10 | Medium | Abuse / rate | `/api/chat/stream` has session auth but no per-user rate or concurrency limit; one account can start many 900 s turns concurrently. | Open — recommend a gateway/per-user limit |
| A11 | Low | Logging | Request lines log session ids and paths (no bodies, no generated code). | Accepted |
| A12 | Medium | Availability | After a per-exec timeout the worker keeps the session in a permanently cancelled state (`execution_cancelled` 503) until `DELETE` or idle expiry. | Open — the Next turn closes its session per turn; recommend auto-evict on timeout |

### Notes on A1/A2 (highest impact)

- A1 is a cost/availability issue, not a sandbox escape: each round is still bounded by
  the worker's 900 s exec timeout and cgroup CPU/memory limits, but the number of rounds
  and total tokens were unbounded. The fix honours `BIOGENIUS_DIALOGUE_MAX_ROUNDS`
  (already documented for the native loop); default stays `Infinity`, so no behaviour
  change unless the operator opts in.
- A2 mattered because the worker is an HTTP/1.1 keep-alive server: anything that makes
  two parsers disagree about body length lets the tail become a second request. The
  worker now fails closed and closes the connection instead of reading on.

## 3. Verified controls (positive evidence)

Real-worker fuzz on biomni-a1 (temporary unit `a1-chat-sec`, port 18795, own delegated
cgroup, `NoNewPrivileges=yes`, empty `CapabilityBoundingSet`):

- sandbox environment is exactly `LANG, LC_ALL, PATH, PWD, PYTHONNOUSERSITE, PYTHONPATH`;
  the chat token appears neither in `os.environ` nor in `/proc/1/environ`;
- sandbox root contains only `a1_sandbox_payload.py bin dev lib lib64 proc runtime tmp upstream usr work`:
  no `/etc`, `/opt`, `/home`, project or service tree;
- host loopback is unreachable from the sandbox (`--unshare-net`);
- one observation is bounded at 100 000 characters;
- 401 for missing/wrong/lowercase/tab/non-ASCII/NUL/duplicate-invalid bearer; token never echoed;
- 422 for traversal (`..%2F`, `%2e%2e%2f`, double-encoded), NUL/CRLF/unicode/over-long session ids,
  malformed/oversized/duplicate-CL bodies; oversized body closes the connection and the
  server stays healthy;
- every worker error body is exactly `{"code": ...}` and never echoes request content;
- SIGTERM drains sessions and exits 0 (see the Linux acceptance report);
- `a1_chat_server` still runs under production hardening (userns bwrap works with
  `NoNewPrivileges` and an empty capability bounding set).

## 4. Residual risks / follow-ups

- **R1 (token budget):** rounds are capped only when the operator sets
  `BIOGENIUS_DIALOGUE_MAX_ROUNDS`. A per-turn token budget (e.g. abort at N provider
  tokens) would bound cost even when the round count is unlimited.
- **R2 (observation channel):** model output is persisted in `a1Events` and sent to the
  provider. The chat sandbox mounts no project files today, so observations cannot carry
  other tenants' data; if project inputs are ever mounted in chat, add a redaction /
  allowlist step before the text becomes a model message or a persisted event.
- **R3 (rate limiting):** add a per-user cap on concurrent turns / turns per minute.
- **R4 (timeout recovery):** close or replace the worker session on `sandbox_timeout`
  instead of leaving it cancelled.
- **R5 (no per-session authz):** if the worker ever accepts more than one client, bind
  sessions to the caller or use per-conversation tokens.
- **R6 (truncation marker):** the payload truncates at 100 000 chars and the server then
  slices to 100 000, so the trailing `[truncated]` marker is cut off. Cosmetic.

## 5. Verification

Adversarial harness against the real worker (temporary unit, no production restart):

```text
fuzz: 54 checks, 50 pass, 10 observations
  The 4 "failures": 2 were harness expectations (header parser strips a leading space;
  a marker string that was itself a valid session id), 1 was A7 (id 120 -> 503),
  and 1 was the lost truncation marker (R6)
  - duplicate Content-Length accepted (first wins)      -> fixed (A2)
  - TE + CL accepted                                    -> fixed (A2)
  - deep JSON -> 503                                     -> fixed (A6)
  - Server header "biomni-chat-a1/1 Python/3.11.18"     -> fixed (A5)
  - PUT/PATCH/OPTIONS/HEAD -> 501 HTML                   -> open (A8)
  - chunked leftover parsed as a second request          -> fixed (A2)
  - session id 120 chars -> 503 a1_run_id_invalid        -> fixed (A7)
```

Regression suites after the fixes:

```text
cd services/biomni-worker && py -3.12 -m unittest test_a1_chat_server -v
  Ran 23 tests ... OK          (6 new hardening tests)

node node_modules/tsx/dist/cli.mjs --test \
  tests/a1-chat-security.test.ts tests/a1-loop.test.ts \
  tests/a1-capabilities.test.ts tests/a1-tool-catalog.test.ts
  tests 34, pass 34, fail 0    (new: prompt fence, round ceiling, redaction, bound)
```

The temp unit (`a1-chat-sec`, port 18795, cgroup `a1-chat-sec.service/sandbox`) and
`/tmp/a1sec` were removed; `a1-chat.service` and `biomni-rpc.service` were not touched.

## 6. Files changed

- `services/biomni-worker/a1_chat_server.py` — TE/duplicate-CL rejection, RecursionError → 422,
  `version_string`, session-id comment.
- `services/biomni-worker/a1_chat_sessions.py` — session id ceiling 115 (matches `chat-` + 120).
- `services/biomni-worker/test_a1_chat_server.py` — 6 regression tests.
- `src/lib/agent/biomni/a1-loop.ts` — operator round ceiling, fenced observations.
- `src/lib/agent/public-chat-error.ts` — new redaction helper.
- `src/app/api/chat/stream/route.ts` — redacted error events.
- `tests/a1-chat-security.test.ts` — new suite.
