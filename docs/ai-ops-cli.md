# AI-ops CLI（骨架）

AI-first ops：超管 CLI + 审批后执行。详见 Project 计划与 Skill；本文件为仓库内索引。

## MVP 命令

| 命令 | 说明 |
|------|------|
| `npm run ai-ops -- login --user … --password …` | 超管登录 → `OpsSession` |
| `whoami` / `logout` | 会话 |
| `propose --action … --payload … [--sensitive --reason]` | 干意图，无副作用 |
| `status [--id]` | 查询 |
| `apply --id … --token …` | 仅批准后执行 |
| `review list\|approve\|reject` | 审阅队列 |

## 路径

- CLI: `cli/ai-ops.ts`
- API: `src/app/api/ops/ai/**`
- UI: `/ops/reviews`
- Skill: `skills/biogenius-ai-ops/SKILL.md`
- Models: `OpsSession`, `OpsChangeRequest`, `OpsApproval`

约束：无天河/VPN 密钥；`refuseFakeCluster` 不变；开发者文案不进用户工作台。
