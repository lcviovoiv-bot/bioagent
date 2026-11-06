# Evidence: live A1 kernel prototype on GCP biomni-a1 (2026-11-05)

Companion to `docs/biomni-rebuild/a1-kernel-proto-deployment-20261105.md`.
All runs are against the temporary delegated unit `a1-kernel-proto.service`
(`127.0.0.1:18796`) on GCP `biomni-a1`, reached from the worktree through an
SSH local-forward. **Production was not changed and stays default-off.**

## Environment at the time of the runs

| Item | Value |
|---|---|
| Worktree | `E:\BioGenius-a1-kernel-prod-20261105` |
| Branch / base | `feat/a1-kernel-prod-20261105` / `de99c190` |
| Host | `biomni-a1` (`biogenius-preprod`, `asia-east1-c`) |
| Unit | `a1-kernel-proto.service`, `User=ubuntu`, `Delegate=cpu memory pids`, **disabled at boot** |
| Server env | `BIOGENIUS_A1_KERNEL=upstream`, `BIOMNI_A1_KERNEL_PORT=18796`, `BIOMNI_A1_KERNEL_HOST=127.0.0.1`, `BIOGENIUS_A1_KERNEL_EXECUTOR=subprocess`, `BIOGENIUS_A1_KERNEL_RESPONSES_FILE=/opt/biogenius/a1-kernel-prototype/responses.json` |
| Token | 48-hex generated with `openssl rand -hex 24`, root:root 0600 in `/etc/biomni-worker/a1-kernel-proto.env`; **redacted in every file here** |
| Upstream | `/opt/biogenius/app/upstream/biomni/biomni/agent/a1.py` (131,901 bytes) |
| Prototype venv | Python 3.11.18, `--system-site-packages` from `biomni_e1` |
| Client | Node `v24.19.0`, `node_modules/.bin/tsx`, `BIOGENIUS_A1_KERNEL_URL=http://127.0.0.1:18796` |

Deployed Python hashes (identical to the worktree files):

    a51491e4f612937d66efe500a98800fdfe9b01e8064fbd41d35983d496ad3a01  a1_kernel_adapter.py
    8fe43610f38e80dbc3f4283f7d4479de8559e300eb590722adc4a41c6352a414  a1_kernel_contract.py
    2629288a084cec137f28b80068570e3ca029bbf54253d7518c2c6dcbe0779dc9  a1_kernel_server.py
    f85d15b4e5bee0e60686c9311c399dcfdf2f0ebbbda7f6912cad256385512758  responses.json (== worktree a1_kernel_proto_responses.example.json)

## File index

| File | What it is |
|---|---|
| `e2e-transport-live.jsonl` | `scripts/a1-kernel-proto-e2e.ts` output after the repo deploy script redeployed the unit: healthz, auth, raw `a1/reply/done`, TS transport normal with `workerCalls=0`, history round-trip, DELETE cancel, AbortSignal cancel, timeout, DELETE/validation edges; `{"section":"summary","result":"PASS","sections":9}` |
| `live-smoke-normal.txt` | repo `scripts/a1-kernel-live-smoke.ts normal` against the live server: reply 42, `workerCalls=0`, `completed` |
| `live-smoke-cancel.txt` | same script `cancel` mode: `AbortError`, `cancelled/turn_cancelled` |
| `live-smoke-timeout.txt` | same script `timeout` mode: `[a1,a1,error]`, `turn_timeout`, `timeout` |
| `deploy-output.txt` | actual run of `scripts/a1-kernel-proto-deploy.sh` on the host (idempotent; token env sha256 unchanged) |
| `remote-evidence-before-redeploy.txt` | unit/systemd identity, cgroup delegation, sockets, redacted env keys, journal of all probe requests, persisted records for completed/cancelled/timeout/history turns, production invariants, fail-closed exit 2, file hashes, venv provenance, no boot symlink |
| `final-evidence-after-redeploy.txt` | the same invariants after the repo deploy script restarted the unit, plus the 16/16 host Python unit test run |
| `ts-unit-tests.txt` | local `tsx --test tests/a1-kernel-transport.test.ts tests/a1-turn.test.ts`: 12/12 pass |

## Exact commands (reconstructed from the runs)

```powershell
# 1. tunnel the loopback-only prototype to the test machine
gcloud compute ssh biomni-a1 --zone=asia-east1-c --ssh-flag="-L" `
  --ssh-flag="18796:127.0.0.1:18796" --command="sleep 3600"

# 2. live transport proof
cd E:\BioGenius-a1-kernel-prod-20261105
$env:BIOGENIUS_A1_KERNEL = "upstream"
$env:BIOGENIUS_A1_KERNEL_URL = "http://127.0.0.1:18796"
$env:BIOGENIUS_A1_KERNEL_TOKEN = "<sudo cat /etc/biomni-worker/a1-kernel-proto.env>"
$env:BIOGENIUS_A1_KERNEL_TIMEOUT_MS = "120000"
.\node_modules\.bin\tsx.cmd scripts\a1-kernel-proto-e2e.ts
.\node_modules\.bin\tsx.cmd scripts\a1-kernel-live-smoke.ts normal
.\node_modules\.bin\tsx.cmd scripts\a1-kernel-live-smoke.ts cancel
.\node_modules\.bin\tsx.cmd scripts\a1-kernel-live-smoke.ts timeout

# 3. local unit tests
.\node_modules\.bin\tsx.cmd --test --test-concurrency=1 tests\a1-kernel-transport.test.ts tests\a1-turn.test.ts
```

Host-side Python proof (deployed files + real pinned upstream; the test tree
uses a symlink so the tests find `upstream/biomni`):

```bash
rm -rf /tmp/a1k-tests && mkdir -p /tmp/a1k-tests/services/biomni-worker
ln -s /opt/biogenius/app/upstream /tmp/a1k-tests/upstream
cp /opt/biogenius/a1-kernel-prototype/app/a1_kernel_*.py /tmp/a1k-tests/services/biomni-worker/
cp services/biomni-worker/test_a1_kernel_{adapter,server}.py /tmp/a1k-tests/services/biomni-worker/
cd /tmp/a1k-tests/services/biomni-worker
PYTHONIOENCODING=utf-8 PYTHONPATH=$PWD /opt/biogenius/a1-kernel-prototype/venv/bin/python \
  -m unittest test_a1_kernel_adapter test_a1_kernel_server -v
# Ran 16 tests ... OK
```

Host-side deploy (the script that produced `deploy-output.txt`):

```bash
scp services/biomni-worker/a1_kernel_{adapter,contract,server}.py \
    services/biomni-worker/a1_kernel_proto.service \
    services/biomni-worker/a1_kernel_proto_responses.example.json \
    biomni-a1:/tmp/a1k-bundle/
scp scripts/a1-kernel-proto-deploy.sh biomni-a1:/tmp/
ssh biomni-a1 'sudo bash /tmp/a1k-bundle/a1-kernel-proto-deploy.sh /tmp/a1k-bundle'
```

## Key observed fields

    # e2e-transport-live.jsonl (after redeploy)
    {"section":"normal-raw","frames":["a1","a1","a1","a1","a1","reply","done"],
     "eventTypes":["thinking","execute","observation","thinking","solution"],
     "reply":"The answer is 42.","done":{"mode":"biomni-a1-kernel","rounds":2},
     "persistedStatus":"completed"}
    {"section":"normal-transport","workerCalls":0,"loopModelCalls":0,
     "totalTokens":0,"persistedStatus":"completed"}
    {"section":"history","sentHistoryItems":3,"persistedHistoryItems":3,
     "persistedStatus":"completed"}
    {"section":"cancel-delete","frames":["a1","a1","error"],
     "deleteResponse":{"status":200,"cancelled":true,"priorStatus":"running"},
     "errorCode":"turn_cancelled","persistedStatus":"cancelled"}
    {"section":"cancel-abort","aborted":true,"persistedStatus":"cancelled"}
    {"section":"timeout","frames":["a1","a1","error"],"errorCode":"turn_timeout",
     "retryable":true,"persistedStatus":"timeout"}
    {"section":"delete-edges","unknownTurn":{"status":404},"invalidBody":{"status":422}}
    {"section":"summary","result":"PASS","sections":9}

Production invariants from `final-evidence-after-redeploy.txt`:

    a1-chat MainPID=567027 ActiveEnterTimestamp=Thu 2026-11-05 14:02:48 UTC (unchanged)
    a1_chat_exec_calls_in_window=0
    kernel_flag_in_prod_env=0
    kernel_flag_in_systemd=0
    kernel_files_in_prod_app=0
    enabled_state=disabled
    proto env sha256=61e4b4ea4b7b24d9eba7f299d45920c8c82dd3277edb813dd2a1286f33cc94b0
    (identical before and after the repo deploy script run)

## Redaction

No bearer token appears in these files. The env file listing was produced with
`sed -E 's/=(.*)$/=<redacted>/'`; the token is only on the host at
`/etc/biomni-worker/a1-kernel-proto.env` (0600 root:root) and in a local temp
file used to set the client environment. Server journal lines contain only
method, path and status; they never contain prompt, code or token values.
