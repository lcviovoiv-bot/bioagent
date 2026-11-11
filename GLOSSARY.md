# Glossary

Short names used in this repository. Each entry is tied to code that is in the tree today.

## BioAgent / 智生云算

The product brand. `src/lib/brand.ts` sets `PRODUCT_NAME_ZH` to 智生云算 and `PRODUCT_NAME_EN` to BioAgent. The English slogan there is "BioAgent: AI-Driven Bioinformatics Agent Platform".

## BioGenius

The Git repository name: `lcviovoiv-bot/BioGenius`. The npm package name in `package.json` is `zhisheng-yun-suan`. Public UI copy uses BioAgent, not this repository name (`scripts/check-public-brand.mjs`).

## Biomni / A1

Biomni is the upstream scientific agent. The [worker lock](services/biomni-worker/UPSTREAM.lock.json) records `biomni.agent.A1` and `A1.go(prompt)` as its public entry and invocation. A1 in the app includes the agent and the runtime boundary around it (`src/lib/agent/biomni/a1-capabilities.ts`). The lock and the observed production runtime both report `0.0.8`. The deployed upstream commit is unrecorded, and differences in effective configuration have been observed.

## upstream/biomni

The vendored Biomni source, checked in as a plain directory. The [worker lock](services/biomni-worker/UPSTREAM.lock.json) records the upstream repository and a reference commit. The [inventory](data/biomni-tools/inventory.json) records the content identity of the checked-in source. The worker sandbox mounts that directory read-only at `/upstream/biomni` (`src/lib/agent/biomni/a1-capabilities.ts`).

## fen / 积分

Money is stored as integer fen. `src/lib/money.ts` defines `FEN_PER_CREDIT = 100` and states that 1 积分 = ¥1.00 = 100 fen. Wallet columns are `availableFen` and `frozenFen` (`prisma/schema.prisma`, model `UserWallet`). `WalletLedger` is the append-only movement log.

## Frozen credits and available credits

`availableFen` is what the wallet can still spend. `frozenFen` on `UserWallet` is the sum held for work in progress. A job's own hold is `TaskBill.frozenFen` while `TaskBill.status` is `running`. Spending checks compare the needed amount with `availableFen` (`src/lib/billing/wallet.ts`, `InsufficientBalanceError`). A freeze moves value from available to frozen; it is not a second currency.

## Tianhe / 天河

The production cluster adapter. `src/lib/hpc/types.ts` lists `tianhe-yh` among adapter names and uses it as the default when `NODE_ENV` is production and `HPC_ADAPTER` is unset. The SSH poller refreshes jobs whose adapter is `tianhe-yh` (`src/lib/hpc/status-poller.ts`).

## hpc:/// paths

A dataset path that already lives on the cluster. `normalizeExternalPath` in `src/lib/datasets.ts` turns an absolute path into a URI: `/data/wgs/sample_R1.fastq.gz` becomes `hpc:///data/wgs/sample_R1.fastq.gz`. Job submission references that URI instead of copying the bytes (`src/lib/hpc/jobs.ts`).

## biomni-worker

The isolated Python process for approved A1 runs. `services/biomni-worker/biomni-worker.service.example` starts `services/biomni-worker/rpc_server.py`. That server answers `GET /healthz` without a bearer token. The same directory also has the A1 chat and kernel HTTP servers (`a1_chat_server.py`, `a1_kernel_server.py`), which answer `GET /healthz` the same way.
