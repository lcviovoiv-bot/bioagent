# Live GCP deployment: upstream A1 kernel prototype (2026-11-05)

Status: **prototype deployed and proven on a temporary unit; production default
remains OFF and unchanged.** No provider LLM, no production flag, no production
service restart, no nginx/TLS exposure.

| Item | Value |
|---|---|
| Worktree | `E:\BioGenius-a1-kernel-prod-20261105` |
| Branch | `feat/a1-kernel-prod-20261105` |
| Base (strict tip) | `de99c190` (E:\BioGenius-a1-strict-20261105) |
| Host | GCP `biomni-a1` (project `biogenius-preprod`, zone `asia-east1-c`, external 34.80.31.64) |
| Unit | `a1-kernel-proto.service` (temporary, delegated, **not enabled at boot**) |
| Listener | `127.0.0.1:18796` (loopback only) |
| Client test path | SSH local-forward Windows `127.0.0.1:18796` -> host `127.0.0.1:18796` |
| Token | 48-hex, `/etc/biomni-worker/a1-kernel-proto.env` (root:root 0600) |
| Evidence | `docs/biomni-rebuild/evidence/a1-kernel-proto-20261105/` |

## What is deployed

```
/opt/biogenius/a1-kernel-prototype/
  app/a1_kernel_adapter.py        (sha256 a51491e4f612937d66efe500a98800fdfe9b01e8064fbd41d35983d496ad3a01)
  app/a1_kernel_contract.py       (sha256 8fe43610f38e80dbc3f4283f7d4479de8559e300eb590722adc4a41c6352a414)
  app/a1_kernel_server.py         (sha256 2629288a084cec137f28b80068570e3ca029bbf54253d7518c2c6dcbe0779dc9)
  responses.json                  (scripted model; sha256 f85d15b4e5bee0e60686c9311c399dcfdf2f0ebbbda7f6912cad256385512758)
  venv/                           (python 3.11.18, --system-site-packages from biomni_e1)
/etc/biomni-worker/a1-kernel-proto.env        (root-only, 0600)
/etc/systemd/system/a1-kernel-proto.service   (installed, NOT enabled)
```

The deployed Python files are byte-identical to the worktree
`services/biomni-worker/a1_kernel_*.py`. The pinned upstream kernel used at
runtime is the host copy already used by production:
`/opt/biogenius/app/upstream/biomni/biomni/agent/a1.py` (131,901 bytes,
2026-11-04 11:26). The adapter imports it from
`BIOGENIUS_A1_KERNEL_UPSTREAM_ROOT`, so the deployed turn really runs
upstream's `A1` graph (`__start__ -> generate -> execute -> __end__`), not the
TypeScript loop and not a stub.

The prototype venv is created from the sandbox runtime interpreter with
`--system-site-packages`, so it inherits langgraph / langchain_openai / pandas
/ requests / tqdm from `biomni_e1` instead of installing a second copy.
`pyvenv.cfg` is in `final-evidence-after-redeploy.txt`.

## Exact environment

Server side (`/etc/biomni-worker/a1-kernel-proto.env`, token redacted here):

```text
BIOGENIUS_A1_KERNEL=upstream
BIOGENIUS_A1_KERNEL_UPSTREAM_ROOT=/opt/biogenius/app/upstream/biomni
BIOGENIUS_A1_KERNEL_EXECUTOR=subprocess
BIOGENIUS_A1_KERNEL_RESPONSES_FILE=/opt/biogenius/a1-kernel-prototype/responses.json
BIOMNI_A1_KERNEL_TOKEN=<openssl rand -hex 24>
BIOMNI_A1_KERNEL_HOST=127.0.0.1
BIOMNI_A1_KERNEL_PORT=18796
BIOMNI_A1_KERNEL_TIMEOUT_SECONDS=600
BIOMNI_A1_KERNEL_MAX_TURNS=64
BIOMNI_A1_KERNEL_MAX_ACTIVE=4
PYTHONIOENCODING=utf-8
```

`BIOGENIUS_A1_KERNEL=upstream` is the flag that allows the whole prototype to
start; without it `a1_kernel_server.py` exits 2 with
`{"error":"a1_upstream_kernel_disabled"}` (evidence section 10 of
`remote-evidence-before-redeploy.txt`).

Client side (TS transport), only for the test process:

```powershell
$env:BIOGENIUS_A1_KERNEL = "upstream"          # selects the kernel transport
$env:BIOGENIUS_A1_KERNEL_URL = "http://127.0.0.1:18796"
$env:BIOGENIUS_A1_KERNEL_TOKEN = "<same token, read with sudo cat on the host>"
$env:BIOGENIUS_A1_KERNEL_TIMEOUT_MS = "120000"
```

`runStrictA1Turn` -> `runKernelA1Turn` uses `BIOGENIUS_A1_KERNEL_URL/TOKEN`
only; the transport falls back to `BIOGENIUS_A1_CHAT_URL/TOKEN` names when the
kernel-specific ones are absent. `BIOGENIUS_AGENT_PROTOCOL=biomni-a1` is **not**
needed and was not set; the kernel flag wins over it in `strictA1Transport()`.

## systemd

```ini
[Unit]
Description=BioAgent A1 upstream kernel prototype (temporary, delegated)
After=network.target

[Service]
Type=simple
User=ubuntu
Group=ubuntu
WorkingDirectory=/opt/biogenius/a1-kernel-prototype/app
EnvironmentFile=/etc/biomni-worker/a1-kernel-proto.env
UnsetEnvironment=PYTHONPATH PYTHONHOME
ExecStart=/opt/biogenius/a1-kernel-prototype/venv/bin/python /opt/biogenius/a1-kernel-prototype/app/a1_kernel_server.py
Restart=on-failure
RestartSec=2
Delegate=cpu memory pids
NoNewPrivileges=yes
CapabilityBoundingSet=
AmbientCapabilities=

[Install]
WantedBy=multi-user.target
```

Observed at 2026-11-05T15:17:22Z: `ActiveState=active SubState=running`,
`User=ubuntu`, `Delegate=yes`,
`ControlGroup=/system.slice/a1-kernel-proto.service`,
`enabled_state=disabled`, `MainPID=578112`, started `15:15:30 UTC` by the
repo deploy script. The unit is deliberately **not enabled**: it does not
survive a reboot.

## Deploy procedure (reproducible)

From the worktree:

```bash
# on the host: stage the bundle
scp services/biomni-worker/a1_kernel_adapter.py \
    services/biomni-worker/a1_kernel_contract.py \
    services/biomni-worker/a1_kernel_server.py \
    services/biomni-worker/a1_kernel_proto.service \
    services/biomni-worker/a1_kernel_proto_responses.example.json \
    biomni-a1:/tmp/a1k-bundle/
scp scripts/a1-kernel-proto-deploy.sh biomni-a1:/tmp/

# on the host
ssh biomni-a1 'sudo bash /tmp/a1k-bundle/a1-kernel-proto-deploy.sh /tmp/a1k-bundle'
```

The script is idempotent: it re-installs the files and restarts the unit, keeps
an existing token, creates the venv only when missing, and verifies
`/healthz`. It never touches `/opt/biogenius/app`, `biogenius.env`,
`biogenius.service` or `a1-chat.service`. `deploy-output.txt` is the actual
run; the env file sha256 was identical before and after that run
(`61e4b4ea...`), so the token was preserved.

## How the test transport reached it

The server listens on loopback only; no nginx location, no firewall change and
no public listener were added. The test process used an SSH local-forward:

```powershell
gcloud compute ssh biomni-a1 --zone=asia-east1-c --ssh-flag="-L" \
  --ssh-flag="18796:127.0.0.1:18796" --command="sleep 3600"
```

then ran from the worktree:

```powershell
cd E:\BioGenius-a1-kernel-prod-20261105
.\node_modules\.bin\tsx.cmd scripts\a1-kernel-proto-e2e.ts
.\node_modules\.bin\tsx.cmd scripts\a1-kernel-live-smoke.ts normal|cancel|timeout
```

`node_modules` in this sparse worktree is a junction to the local main
checkout's dependency tree; no dependency was installed on the host beyond the
prototype venv.

## Proof matrix (live, against the deployed process)

| Claim | Probe | Observed |
|---|---|---|
| normal `a1` / `reply` / `done` | raw POST | frames `["a1","a1","a1","a1","a1","reply","done"]`, types `thinking,execute,observation,thinking,solution`, `done.mode=biomni-a1-kernel`, `done.rounds=2`, reply `The answer is 42.` |
| TS transport normal | `runStrictA1Turn` with throwing loop worker/model | reply 42, rounds 2, totalTokens 0, `workerCalls=0`, `loopModelCalls=0`, persisted `completed` |
| history | POST 3 history items + GET record | 3/3 persisted verbatim; query persisted; status `completed`. Model seeding is proven by `test_history_is_seeded_before_the_query` (16 host tests, below) |
| cancel via DELETE | DELETE while `execute` running | DELETE 200 `cancelled=true` (prior `running`), stream ends `error turn_cancelled`, record status `cancelled` |
| cancel via AbortSignal | transport abort after `execute` | `AbortError`, transport DELETE observed in journal, record `cancelled/turn_cancelled` |
| timeout | POST `timeoutSeconds=1` on 6 s execute | frames `[a1,a1,error]`, `turn_timeout retryable=true`, record status `timeout` |
| DELETE edge | unknown turn / missing bearer | `404 kernel_turn_not_found` / `401 unauthorized` |
| auth | POST/GET/DELETE without bearer | all `401 unauthorized` |
| default off | same binary with flag unset | exit 2, `{"error":"a1_upstream_kernel_disabled"}` |
| fail-closed config | token missing/flag missing at startup | exit 2 (unit would not start) |
| worker calls = 0 | throwing loop executor + journal | 0 calls; `a1_chat_exec_calls_in_window=0`; `BIOGENIUS_A1_KERNEL_EXECUTOR=subprocess` |
| production untouched | systemd + env + app dir | `a1-chat` MainPID 567027 / ActiveEnterTimestamp 14:02:48 UTC unchanged; 0 kernel flags in production env/units; 0 `a1_kernel*` files in `/opt/biogenius/app` |

Host unit tests: 16/16 pass on the host with the deployed files and the real
pinned upstream (`test_a1_kernel_adapter` 9 + `test_a1_kernel_server` 7).
Local TS tests: 12/12 pass (`tests/a1-kernel-transport.test.ts` 8 +
`tests/a1-turn.test.ts` 4).

## Rollback (exact)

The prototype never changed production configuration, so rollback is only
"remove the temporary unit and its files":

```bash
sudo systemctl stop a1-kernel-proto.service
sudo systemctl disable a1-kernel-proto.service   # no-op; unit is not enabled
sudo rm -f /etc/systemd/system/a1-kernel-proto.service
sudo rm -f /etc/biomni-worker/a1-kernel-proto.env
sudo rm -rf /opt/biogenius/a1-kernel-prototype
sudo systemctl daemon-reload
sudo systemctl reset-failed a1-kernel-proto.service 2>/dev/null || true
```

Then close the SSH forward and unset the client variables. Production rollback
is unchanged and independent: unset `BIOGENIUS_A1_KERNEL` (it was never set in
production) — the conversation falls back to native dialogue, or to the strict
TypeScript loop if `BIOGENIUS_AGENT_PROTOCOL=biomni-a1` is set.

## Gaps / what this does NOT prove

1. **No provider LLM.** The model is a scripted response file
   (`responses.json`); every turn replays the same two assistant strings.
   `totalTokens` is honestly 0. A real deployment must replace
   `ScriptedKernelRunner` with the provider model and report usage through
   `done`.
2. **The executor is not the production sandbox.** `subprocess` runs code with
   the host venv interpreter, not inside bwrap + cgroup v2 + no-network. For a
   real turn point `BIOGENIUS_A1_KERNEL_EXECUTOR=http` at the existing
   `a1-chat` worker (`/v1/chat/a1/exec`); that is exactly the path with
   `workerCalls>0`, and it was intentionally **not** used here.
3. **Persistence is in-memory.** TurnStore is bounded (64) and lost on restart
   /redeploy. No DB row, replay store, or multi-process coordination.
4. **Cancellation is cooperative.** The server deadline and DELETE set an
   event; the adapter checks it before/after the model call, before/after
   execute and between graph steps. A child process that ignores its own
   timeout holds the turn until it returns (in this proof the 6 s sleep is why
   timeout/DELETE complete only after the child exits).
5. **Single-turn stdout redirect.** `run_turn` globally replaces
   `sys.stdout` for the duration of a turn to silence upstream prints;
   concurrent turns in one process would interleave. `MAX_ACTIVE=4` is a slot
   limit, not a concurrency-safety proof; the proof ran turns sequentially.
6. **History is proven at the contract and adapter level.** The live route
   echoes POST history in the GET record, and the adapter unit test proves the
   seeded messages are in the model input (system + history + query). A live
   scripted model cannot demonstrate content-dependent behaviour because it
   ignores message content.
7. **No TLS / nginx / public exposure.** The route is loopback-only and was
   reached through an SSH forward. A real client deployment needs an nginx
   location + cert + token rotation + CORS/CSRF review; none was added,
   consistent with "keep default off".
8. **No SSE keep-alive/heartbeat/reconnect.** The response sets
   `Cache-Control: no-store` and `X-Accel-Buffering: no`, but a long turn behind
   a buffering proxy still relies on the 900 s proxy read timeout pattern used
   by `a1-chat`. Server timeout is 600 s by default.
9. **Venv inherits the sandbox runtime.** `--system-site-packages` means the
   dependency set is whatever `biomni_e1` currently has; it is not a pinned
   production lock. `requirements-a1-kernel-prototype.txt` remains the nominal
   dependency list.
10. **No app/UI change.** `engine.ts` already selects the kernel transport when
    the flag is set; no Next.js build, browser pass, or production env change
    was made. The flag remains unset in production.
11. **Prototype token handling.** The token lives root-only on the host and in
    a local temp file during tests; it is not committed. The test journal only
    logs method/path/status, never bodies, prompts or code.
