# Model balance runbook (DeepSeek / A1 kernel)

Incident 2026-11-09: users saw "科研模型暂时不可用".

## Root cause

Upstream DeepSeek returned HTTP 402 Insufficient Balance. The A1 kernel converted the exception into SSE `a1_kernel_turn_failed`, so BioAgent showed the generic model-unavailable copy.

Not the cause: kernel token/ticket, Next runtime env, or kernel source.

## Evidence pattern

Kernel host (GCP biomni-a1) journal at the failure time:

```text
a1_kernel_adapter.py:600 run_turn
  -> biomni/agent/a1.py:1398 generate
  -> openai.APIStatusError: Error code: 402
     {'message': 'Insufficient Balance', 'type': 'insufficient_balance_error'}
```

Engine log:

```text
a1_turn_failed {
  code: 'KernelA1Error:The upstream kernel turn failed.',
  protocol: 'biomni-a1',
  transport: 'kernel',
  events: 0
}
```

## Check

On the kernel host, use the kernel provider key (not CHAT/WORKER token):

```bash
curl -sS https://api.deepseek.com/user/balance \
  -H "Authorization: Bearer $DEEPSEEK_API_KEY"
```

Healthy response has `is_available: true` and a usable `total_balance`.

## Recovery

Top up the DeepSeek account for the key configured in the A1 kernel. No BioAgent source/env change is required; the kernel recovers on the next turn.

Verify with a real app turn:

```bash
curl -sS -X POST https://bioagent.cloud/api/chat \
  -H "Content-Type: application/json" \
  -H "Cookie: <session>" \
  -d '{"query":"Reply with exactly: PONG","mode":"chat"}'
```

Expected: HTTP 200, `reply: "PONG"`, `decision.source: "model"`.

## Alert thresholds

```text
warn  < 10 CNY
page  < 5 CNY
```

Balance is consumed per turn (observed ~0.2–0.5 CNY per short turn). At 0 the exact incident recurs.

## Follow-up (not implemented)

Map provider 402 to a distinct retryable kernel error code so the UI/log names balance exhaustion instead of the generic `a1_kernel_turn_failed`.
