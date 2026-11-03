# A1 child LLM env allowlist + DeepSeek Custom (2026-11-03)

Syncs the live biomni-a1 `rpc_server.py` child-env allowlist patch into git.
**This PR is code/docs only.** Live allowlist + loopback CONNECT proxy are already
applied on biomni-a1. No DNS/ICP change and no prod tip APPLY in this PR.

## Why

`execute_a1` builds a restricted `Popen` env. Keys not on the allowlist never
reach the A1 child, so Biomni Custom / DeepSeek settings on the host were
invisible even when present in the systemd unit.

## DeepSeek via Biomni Custom (host env, no secrets in git)

```bash
BIOMNI_CUSTOM_API_KEY=<secret>          # never commit
BIOMNI_CUSTOM_BASE_URL=https://api.deepseek.com/v1
BIOMNI_LLM=deepseek-chat
BIOMNI_SOURCE=Custom
# optional:
# BIOMNI_LLM_MODEL=deepseek-chat
# BIOMNI_TEMPERATURE=0
```

Related keys also forwarded when set: `OPENAI_BASE_URL`, `OPENAI_API_BASE`,
`DEEPSEEK_API_KEY`, `DEEPSEEK_BASE_URL`, `DEEPSEEK_MODEL`.

Existing OpenAI / Anthropic / Azure / Google / Gemini / AWS / proxy / SSL keys
remain on the allowlist.

## Child allowlist must include those keys

Source of truth: `A1_CHILD_ENV_ALLOWLIST` in `services/biomni-worker/rpc_server.py`.
Unit assertion: `test_a1_child_env_allowlist_forwards_deepseek_custom_keys`.

## HTTPS_PROXY for `allowlisted-proxy-v1`

When `BIOMNI_EGRESS_POLICY=allowlisted-proxy-v1`, the worker requires a working
HTTPS proxy. On biomni-a1 this is a **loopback CONNECT** proxy on `:3128`:

```bash
HTTPS_PROXY=http://127.0.0.1:3128
HTTP_PROXY=http://127.0.0.1:3128
NO_PROXY=127.0.0.1,localhost
```

Sample (no secrets) under `scripts/`:

- `biomni-allowlist-proxy.py` — tiny allowlisted CONNECT proxy
- `biomni-allowlist-proxy.service` — systemd unit example (`User=ubuntu`)

Install sketch (ops, not this PR): copy the `.py` to `/usr/local/bin/`, enable the
unit, confirm `ss -ltnp | grep 3128` and that DeepSeek CONNECT is permitted.

## Smoke evidence (no secrets)

Already observed after live allowlist+proxy on biomni-a1:

| Path | Result |
|------|--------|
| a1 loopback `POST /v1/approved-runs/execute` | **200** `status=completed`, text contains `pong` (runId `7e833379-…`) |
| prod → `https://34.80.31.64:8443` execute (CACERT + worker token) | **200** `status=completed` `pong` (runId `a9f51f6f-…`) |

## Non-actions (explicit)

- No DNS / ICP change
- No production tip APPLY / deploy
- No `BIOGENIUS_A1_ENABLED=1` flip in this PR
- No real API keys committed
