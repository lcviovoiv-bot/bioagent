# funding 硬门复测：25 / 25 不阻断（2026-11-24 晚）

> 对象：`附录-101技能逐项审计.csv` 里 `cause_primary = funding_epoch_unverified` 的 **26 条**技能。
> 第 1 条（`clinical-trial-design-simulation`，产出 `size.csv` 190 B）已于上一轮抽测；
> 本文覆盖**剩余 25 条**，方法与之同源。
> 证据目录 `E:/tmp/funding-25/`（`slugs.json`、`runs.jsonl`、`results.json`、`sse-*.txt`×25、
> `conv-*.json`×25、`files/*.csv`×25、`batch.mjs`）。

## 0. 结论

**25 / 25 通过，0 条仍被拦，0 条无法判定，0 条跳过。** 加上上一轮的 1 条，26 条全部实测不再被
`funding_epoch_unverified` 拦截。台账里这 26 条是 **frozen 通道的历史状态**，不是当前缺陷。

## 1. 怎么测的（等价于 UI「在对话中打开」）

| 环节 | 做法 |
|---|---|
| 身份 | demo 账号登录拿 `zs_session` |
| 入口 | `POST /api/chat/stream`，body `{query, skills:[slug], mode:"orchestrate"}`；`skills` 即 `NewTaskView.tsx:474` 从前端发的字段（值来自 `?skill=`） |
| 提示词 | 统一一句「写 3 行 demo.csv」的最小产文件指令（口径同上一轮 `size.csv`），**不是**各技能的真实科研题 |
| 判据 | SSE 走完 `stage → a1 → observation → solution → cards → done`；结果区出文件名；`GET /api/files/...` 200 且有字节 |
| 并发 | 3，总窗口 1 m 37 s（12:17:51Z → 12:19:27Z），本机直连稳定，0 次重试（未需切 GCP） |

## 2. 结果

- 25 条全部 `POST /api/chat/stream` → **200**，各出 1 个 `demo.csv`（12 B × 18 条 / 16 B × 7 条），
  下载全 200 且有字节；`error` 事件 **0**。
- 25 份 SSE + 25 份会话 JSON 里 `funding` / `epoch` / `insufficient_balance` / `额度` / `积分不足`
  命中 **0 行**。
- worker 只读交叉验证：`a1-kernel-proto` 同窗口 **104 个请求全 200**、26 个会话 ID（25 + 1 探测），
  `grep -E "funding|epoch"` **0 行**。
- 单条耗时 7.6–12.4 s。

## 3. 为什么不拦了（机制，不是「碰巧」）

门本身没动：`src/lib/agent/runtime-funding-authority.ts:80` 一带仍会抛 `funding_epoch_unverified`。
变化在调用侧：

- `src/lib/agent/runtime/billing.ts:88-91`：当 `billingAuthority = "usage"` 时**根本不解析**
  epoch / origin / decision，自然不会抛 epoch 未核验。
- `src/lib/agent/a1/gate-mode.ts:18`：只有显式 `BIOMNI_A1_GATE=frozen` 才走 frozen 通道；
  默认已是 `biomni`（→ `fundingScope: "usage"`）。
- 那 26 条台账记录产生于 frozen 通道时期，属历史状态。

## 4. 边界（不要过度销账）

1. 本文只覆盖 **funding 门**。提示词不是各技能的真实科研题，**不证明这些技能的科学产出**；
   台账里 `result_area_visible=no` / `content_verified=n/a` 仍需按真实题另测。
   可以销的只有 `artifact_status = never_executed_blocked` 这一类。
2. `usage` 通道**不预冻结、不查余额**，所以「余额不足 fail-closed」这一态本轮未覆盖
   （余额为 0 时的 402 行为见 `A1` 部署契约，与 funding 门是两件事）。
3. 技能是否真的被读进 prompt，响应里没有回显字段可证（`turnSkill` 已进引擎，
   但 SSE/会话 JSON 不回传该字段）。
4. `biomni-rpc-a1` / `a1-chat` 两个 unit 在该窗口的 `journalctl` 无输出，
   worker 侧证据只覆盖 kernel 网关这一层。

## 5. 对台账的影响

- `funding_epoch_unverified` 26 条 → **0 条待验**（26/26 实测不阻断）。
- 「55 项未取得所需文件」的最大两块（49 产物未发布 + 26 funding）里，
  funding 这块可以结案；产物发布那块仍是执行链路问题，见 `SKILLS-RETEST-20261124.md`。
