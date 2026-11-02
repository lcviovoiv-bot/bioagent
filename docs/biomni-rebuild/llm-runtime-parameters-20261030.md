# Explicit generation parameters — phase 1

This change is offline protocol plumbing, not commercial Biomni parity or production activation. Existing model/provider/temperature defaults and credential routing are unchanged. No provider keys, account spending, DNS or production configuration are changed.

## Operator settings

- `LLM_MAX_OUTPUT_TOKENS`: optional integer from 1 through 131072, sent as `max_tokens`. This is a service guardrail, not the provider's model-specific capacity. Anthropic retains 8192 when omitted; compatible transports retain the old omitted-field behavior.
- `LLM_REASONING_EFFORT`: optional `none`, `low`, `medium`, or `high`, sent as `reasoning_effort` only for the OpenAI-compatible transport. Requires an explicit output limit. Operators must verify the selected deployment supports this field and value. An unsupported provider response fails without a retry/downgrade.
- Anthropic effort configuration is rejected: its thinking API is not implemented by this adapter. Official DeepSeek effort is also rejected because this transport deliberately requests disabled thinking and stores content-only history.
- `BIOMNI_TEMPERATURE` already supports an explicit 0.1 override. This patch does not activate it or set a default 32768 output limit.

Explicit helper credential/model overrides in `overrideLlmConfig` remain isolated from ambient generation settings, as before. Normal scientific dialogue calls use the environment resolver. Programmatically supplied generation parameters are validated again before any network request; errors contain fixed codes only.

## Evidence boundary and follow-up

Archived commercial session observations record 0.1 / 32768 / high, but a platform alias is not proof of a purchasable model ID, endpoint or identical effort semantics. Fireworks documents `reasoning_effort` as model-specific: https://docs.fireworks.ai/api-reference/post-chatcompletions . A named effort is not a monetary cap, and `max_tokens` accounting may include reasoning differently across providers. Independent per-user/run cost controls remain necessary before public activation.

Still pending: verified provider capability/version mapping; reasoning-history requirements for tool loops; 12000-token in-conversation compaction with the actual tokenizer; context/output budget coordination; immutable per-run effective configuration and exact usage reconciliation; actual bounded provider tests; public signup budget gates. No arbitrary provider JSON passthrough or automatic model fallback is introduced.

Tests use synthetic credentials and mocked HTTP only. Heavy integration/type checks remain scheduled for Tianhe; ARM64 evidence does not replace x86_64 release verification.
