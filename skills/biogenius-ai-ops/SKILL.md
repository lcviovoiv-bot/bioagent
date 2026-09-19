---
name: biogenius-ai-ops
description: >-
  Operate BioGenius / 智生云算 admin config via the ai-ops CLI with mandatory
  human approval. Use when changing ops config, wallets, invoices, customers,
  or any admin mutation through AI — never bypass approval or paste secrets.
---

# BioGenius AI Ops（三重防护）

通过 **CLI + 审批** 做运维变更。完整方案见仓库外 Project `docs/ai-ops-cli-plan.md`（或本仓 PR 说明）。

## When to use

- 改配置、调钱包、处理开票、改客户资料、批量运维写操作
- Agent 需要 ops/admin 能力时

## Triple protection

1. `ai-ops login` — 仅 `role=super`，会话有 TTL（`~/.biogenius/ops.json`）
2. 先 `propose`，人工批准后才 `apply`（带 approvalToken）
3. 用户数据/钱包/开票：`--sensitive --reason "..."`，进 `/ops/reviews`

## Commands

```bash
npm run ai-ops -- login --user admin --password '***'
npm run ai-ops -- whoami
npm run ai-ops -- propose --action wallet.adjust --payload '{"userId":"...","amountFen":100,"note":"..."}' --sensitive --reason "补偿"
npm run ai-ops -- status --id <id>
npm run ai-ops -- review list
npm run ai-ops -- review approve --id <id>
npm run ai-ops -- apply --id <id> --token <approvalToken>
npm run ai-ops -- review reject --id <id>
```

## Hard rules

- Never bypass approval / never paste tokens or Tianhe-VPN secrets in chat
- Do not invent `yh-` cluster ids (`refuseFakeCluster`)
- Developer messages stay off user workbench panels (`/ops` OK)
