# Unified scientific dialogue, 2026-10-27

> **Superseded in part (2026-11-04).** The task-card approval described below was removed: a chat proposal now locks and submits itself, and 「批准/开始/执行」 in the conversation performs the real submit. See [biomni-dialogue-flow-20261104.md](biomni-dialogue-flow-20261104.md). Everything else here (one model-owned loop, clarification lifecycle, resource honesty) still holds; `BIOGENIUS_CHAT_AUTO_START=0` restores the old two-step gate.

This continues the RNA-seq fix from merged PR #300. The new base is `6d29754f` (57 subsequent main-branch commits), including model HTTP cancellation/usage fixes, clarification claim recovery, and the credential-separated A1 controller/broker. Unmerged auth and runtime PRs were inspected as repository status, not folded into this change.

## Resulting behavior

Every live scientific request now follows one model-owned dialogue/tool loop. The independent closed-family classifier and fixed workflow cascade do not decide which questions the live model can ask, and cannot overwrite a successful model reply. The model can explain, inspect project data, discover/read method references, ask a contextual form, or propose an official A1 research task. `BIOGENIUS_CHAT_LLM=0` retains explicit offline/test compatibility; a missing or failed live model produces an availability notice instead of silently selecting a fixed workflow.

The existing generic clarification card is reused with bounded, server-validated question IDs, choices, descriptions and recommendations authored by the model. Questions are not limited to RNA-seq slots. IDs and topics remain server-owned, submissions retain the claim/recovery/idempotency path, and a form cannot approve execution. Saved context includes actual question/option meanings and the original research goal, including while the next card is processing. Clarification and proposal cannot happen together, and at most one proposal attempt is allowed per turn.

Resource discovery uses the repository's research-skill catalog and Biomni resource indices as references. It does not claim that missing skill scripts, data lakes, dependencies or compute environments are installed. File inspection remains owner/project-scoped. All computation still requires a reviewed A1 proposal and explicit task-card approval; no arbitrary code runs in web chat.

## Model configuration and transport

The dialogue, data summaries, literature extraction, plan revision and log diagnosis use `llm-client.ts`. It resolves Biomni profile settings first, explicit generic settings second, and the legacy DeepSeek tuple last. Legacy `LLM_API_KEY` alone keeps its earlier DeepSeek meaning. Provider/model/endpoint/key tuples are not mixed, so selecting Anthropic cannot silently forward an old DeepSeek credential. Anthropic Messages and OpenAI-compatible completions normalize to the same dialogue/tool contract. The pinned open-source Biomni defaults live in `config/biomni-llm-profile.json`; the hosted Biomni service's private prompt/model configuration is not supplied by this repository.

The OpenAI-compatible path reuses main's `model-http.ts` validation and content-only DeepSeek mode. Both transports refuse redirects, preserve cancellation through response bodies, bound timeouts, expose stable errors, and never retry ambiguous sends. Only reported completed usage is counted, including when a later model round fails.

For actual chat/A1 model alignment, configure the same `BIOMNI_LLM` (or `BIOMNI_LLM_MODEL`), `BIOMNI_SOURCE`, base URL and optional `BIOMNI_TEMPERATURE` in the web service and trusted broker environment. Keep the app credential in its existing credential location and the broker credential in its owner-only private config; do not put provider keys into the sandbox/controller or plan. The broker's configured model must match this shared profile. Its existing fixed DeepSeek destination and private model allowlist remain authoritative: a conflicting provider/model/endpoint fails before a provider request. A non-DeepSeek dialogue profile does not enable that provider in the execution broker. No production configuration, deployment, install, download or model purchase was performed.

## Validation

The mocked-provider suite admits all 68 registered pipelines through the same model path. API examples cover RNA-seq, single-cell, ATAC, methylation, proteomics, spatial analysis, WGS, prognosis, paper reproduction, public-data/ceRNA, structure/docking planning and conceptual questions. These establish routing/interaction contracts, not scientific result correctness or equality with a private hosted model.

Completed checks:

- Model HTTP/cancellation, summary usage, shared profiles, domain helper parsing, offline compatibility and scientific-dialogue unit checks: 115 passing; two additional resource/partial-usage regressions also pass.
- HTTP/SSE, owned A1 proposals with arbitrary option meanings, no billing/approval from answers, idempotent replay, existing chat/data-tool APIs and damaged context isolation: 29 passing.
- Additional clarification state/recovery, multi-turn boundaries and the original RNA-seq regressions: 55 passing. Together with the two added unit checks, these runs contain 201 distinct Node checks.
- Python shared-profile tests: 4 passing. Existing credential broker tests: 10 passing, 2 platform-specific skips.
- The first combined API run hit its 30-second SQLite/Prisma fixture initialization timeout. Re-running the isolated fixture with a 60-second bound passed all four universal-dialogue API tests; subsequent API regression checks passed. No provider request was involved in that failure.

Full `tsc --noEmit` remains blocked by 40 diagnostics from the shared preinstalled Prisma client (notification/audit models and usage reservation fields). The same missing fields were present in the earlier baseline; their schema/source files have not changed through `6d29754f`. No diagnostics point to this change's files. The borrowed dependency directory was not regenerated or updated. Main's updated finalization fault tests now pass. ESLint passes for all changed runtime TypeScript modules; `git diff --check` passes.

Detailed command output is retained locally under `D:\Bioserver\logs\rnaseq-intake-20261026\unified-*.log`. The earlier RNA-seq note records the earlier baseline and should be read together with these newer validation results.

This change aligns the domain-independent dialogue mechanism, model configuration and A1 handoff. It does not reproduce proprietary hosted Biomni prompts, establish matching live deployment settings, or certify scientific outputs for every domain. Live provider behavior and the approved isolated runtime require a separate operational acceptance run.
