# RNA-seq clarification parity, 2026-10-26

The request for differential expression analysis **and** a volcano plot previously matched the plotting keyword first. File classification also interpreted expression SVGs and `featurecounts.log` as matrices based on their names. Answering the resulting differential-table question without a table moved to inspection, then fell through the legacy drafting cascade and displayed `ProposalNotReadyError`.

The RNA-seq intake now collects the missing data source, comparison design, significance criteria and deliverables together, using the choices in the supplied Biomni example. Existing input files are acknowledged; known information is omitted from the form. Recommendations remain unselected. Explicit requests to plot an existing differential table keep their plotting route.

SVGs, images and logs cannot become matrices or differential tables from their names or kind tags. Explicit source selection controls both required files and pipeline choice. The model cannot downgrade the mixed RNA-seq request into a plotting question or provide a topic that breaks submission routing.

Successor cards carry server-authored accumulated answers, including while the submitted card is processing. The proposal receives canonical option labels, numeric threshold definitions and explicit output lists. Submissions and bare continuations waiting for files remain in inspection; they do not attempt drafting or freeze credits.

## Validation

Base: `a719ad2e45be99dd2cd0945a20fbcae5e8eb24cd` from `biogenius-biomni-rebuild`. Changes live on `codex/rnaseq-clarification-20261026` in a separate worktree. No server, production data or service changes were made. Only installed Node/Prisma/tsx tools were used.

71 checks passed with:

```powershell
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/rnaseq-intake-api.test.ts tests/rnaseq-intake.test.ts tests/dialogue-policy.test.ts tests/clarification-contract.test.ts tests/chat-clarification-dynamic-boundary.test.ts
```

Coverage includes the exact user request, no-input intake, actual FASTQ acknowledgment, misleading SVG/log filenames, the legacy `第一个` submission, continue without files, selected-source gating, model topic normalization, public-data successor context, and actual proposal propagation of strict thresholds and full-report outputs during successor processing. Wallet freeze remains zero in the API regressions.

The broader clarification API suite passes 11 of 13 checks. Its two finalization fault tests expect an unbound plan, but the existing A1 draft path already binds the conversation. Both failures reproduce on the unchanged base in a separate baseline worktree. TypeScript diagnostics likewise match the base exactly: the shared installed Prisma client lacks notification/audit models and usage reservation fields. No client regeneration, package installation or update was performed. `git diff --check` passes.

Local validation logs: `D:\Bioserver\logs\rnaseq-intake-20261026` (targeted tests, broader API checks, TypeScript diagnostics and baseline comparisons).

This change aligns the supplied RNA-seq clarification flow. It does not establish equivalence of BioAgent and Biomni across other analyses or deploy the change to the live service.
