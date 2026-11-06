# Biomni 1:1 卡点统计与上线（开店）条件

日期：2026-11-06  
基线：strict `e26b7b3d`；生产 `e6209b3c` / `3LaOLILvZQLF4WobxZQs2`

## 1. 数字总览

### 1.1 Parity manifest（1,615 行）

| 状态 | 行数 | 占比 |
|---|---:|---:|
| full | 121 | 7.5% |
| partial | 811 | 50.2% |
| missing | 552 | 34.2% |
| fail-closed | 131 | 8.1% |

按域：ui.control 998、tool.matrix 224、api.route 155、ui.page 110、tool.audit 40、tool.offline 52、kernel.a1 12、api.sse 12、ui.state 8、kernel.r 4。

### 1.2 页面审计（110 页，v2）

| 状态 | 页数 | 占比 |
|---|---:|---:|
| parity | 70 | 63.6% |
| partial | 12 | 10.9% |
| stub | 3 | 2.7% |
| divergent | 13 | 11.8% |
| absent | 0 | 0% |
| n/a | 12 | 10.9% |

已收口 95 页（parity 70 + divergent 13 + n/a 12）；仍缺口 15 页（partial 12 + stub 3）。

### 1.3 工程门

| 门 | 结果 |
|---|---|
| 生产主路由 | 8/8 200 |
| 集成 tsc | 0 |
| api-route-smoke | 3/3 |
| panel states | 17/17 |
| settings + skills | 31/31 |
| Atlas / MJFF | 12/12 + 4/4 |
| A1 中文流 | 200，0 parse_error，正常 done |
| worker offline | 110 tests |
| worker 全量 | 282 tests，1 fail/7 error，均为 pandas 环境缺失 |
| manifest validator | 7/7 |

## 2. 卡点清单（按上线阻塞度）

### P0-1 发布路径未闭合

- 现象：严格分支与 main 历史分叉；生产是从 strict 构建部署，main 没有同一提交。
- 证据：main 最新 `8119c129` 是文档快照，代码旧于 strict；集成 HEAD `e6692e59` 已绿但未进 main。
- **已解决（2026-11-06）**：按用户授权，main 已强制替换为 strict `55fcdaae`；旧 main `bdc6907f` 删除；PR #484 自动变为 **MERGED**。
- 现在 `main == feat/biomni-a1-strict-20261105 == 55fcdaae`，不再存在分叉。
- 解决需要：
  1. 决定 main 策略：替换 main / 新建 release 分支 / 继续用 strict 部署。
  2. 集成分支合并 strict 最新（含 Check 修复、delta 文档）。
  3. 全量 CI 绿后打 tag，保留回滚点。
  4. 若替换 main，需一次明确的 force-push 授权，不能由代理自行决定。

### P0-2 15 页仍 partial/stub

- 现状：v3，parity 70 / partial 12 / stub 3 / divergent 13 / absent 0 / n/a 12。
- 仍缺口 15 页，主要是：
  - 共享 todo/notes 空态已核对，不再单列
  - compute machines/background/runs（3）
  - settings OAuth（1；邮箱变更已关闭）
- 解决需要：
  1. 逐项实现或按抓包标 n/a。
  2. 重新生成 v3，确认缺口下降。
  3. 不能把“已实现但未重审”继续算 partial。

### P0-3 A1 上游 kernel 未进生产 → **已解决**

- 生产 `BIOGENIUS_A1_KERNEL=upstream` 已开启，URL/token 指向 GCP `a1-kernel-proto.service`。
- 内核已从 scripted 切到真实 **DeepSeek**（`deepseek-chat`，`DEEPSEEK_API_KEY`）。
- 执行器切到现有 worker HTTP `/v1/chat/a1/exec`，每轮独立 session，保留 bwrap/cgroup 沙箱。
- 生产实测：
  - `What is 2+2?` → solution 4，done。
  - `Use Python to compute 6*7` → execute `print(6*7)` → observation `42` → solution 42。
- 服务已 `enable`，开机自启；health：`mode=biomni-a1-kernel-provider`。

### P1-1 科学审查 → **已实现**

- 抓包没有打开态 DOM，但生产已接真实 DeepSeek。
- `POST /api/science-review` 返回四段：Approach / Materials / Hallucinations / Limitations。
- 结果写回 message payload；UI 对话框有 loading/error/retry。
- 生产用 6×7 会话实测 200，返回真实审查文本。

### P1-2 支付通道 → 阻塞：control 账本

- 用户改为使用现有微信/支付宝，不需要 Stripe。
- 生产微信/支付宝商户凭据齐全；LIVE_PAYMENTS=1，cutover gate 已开。
- 但生产 walletAuthority() 固定为 control，本地 /api/payments 返回 control_payment_recipient_binding_unavailable；Prisma 钱包写入被只读守卫拒绝。
- 已用 3001 临时实例验证 A：设 BIOGENIUS_CONTROL_PROXY=1 后 /api/auth/me 返回 502 control_unreachable，/api/payments 503；A 当前不可用。
- 需要二选一：
  A) 修复 Go control 服务/网络后重试；
  B) 明确授权本地账本模式（会与 Go 账本形成双写，现有代码明确禁止）。
- 不能静默切本地账本。

### P1-3 工具矩阵仍大

- 现象：tool.matrix 224 行中仍有 missing/partial；manifest 总 missing 552。
- 解决需要：
  1. 冻结上线工具清单：可离线 / 精确 fail-closed / 外部入口。
  2. 对 fail-closed 工具验证真实报错语义。
  3. 不以占位函数充数。

### P1-4 生产磁盘容量

- 事实：2026-11-06 部署时服务器磁盘 100%，scp 失败；原因是 /opt/biogenius/releases 累积 11 个 459MB 备份。
- 已处理：保留 pre-atlas2 / pre-fullscreen / pre-0.2.5，删除其余；100% → 64%，释放约 14GB。
- 已补脚本：`scripts/deploy-next-release.sh`，部署前检查至少 1GiB，保留最近 2 个 release + 基线，然后 rsync/restart/smoke。

### P1-5 Worker CI 环境

- 现象：Windows 全量 worker 282 tests 中 1 fail/7 error，均为 pandas 缺失。
- 解决需要：CI 固定 Python 3.12 + pandas/scipy 镜像；不要用 Store 的 `python` stub。

### P2-1 暗色不是抓包参照

- 现象：抓包只有 light；暗色是产品扩展。
- 解决：默认 light；暗色单列为产品功能，不纳入 1:1 验收。

### P2-2 v2 剩余 40 页

- v2 已把 Share/fork/results/pipeline/team/files/Atlas detail 等升 parity。
- 剩余 40 页按 v2 的 top list 逐项关闭，不再用旧 54。

## 3. “开店”需要什么

### 3.1 必须先做的决策

1. **复刻范围冻结**：哪些页面/状态必须 parity；哪些标 n/a（科学审查、暗色）。
2. **发布策略**：main 替换还是 release 分支；谁授权 force-push。
3. **内核策略**：TS loop 还是 a1.py；是否上真实 provider。
4. **商业化范围**：是否收费；收费则账单/支付单独立项，不混入 1:1。

### 3.2 工程交付

- Page audit v2 + 缺口清单
- 全量 CI 绿（tsc、API、SSE、UI、settings、Atlas/MJFF、worker）
- 生产部署回滚演练
- kernel 金丝雀与监控
- 工具清单冻结 + fail-closed 验证
- 1680/390 light 截图与 DOM 指标归档

### 3.3 运营/合规

- 生产 DB 备份与迁移记录（settings/share 已做）
- 监控：5xx、A1 timeout、SSE 断流、share 404
- 用户协议/隐私/退款/发票（若收费）
- 客服与故障公告模板

## 4. 结论

- **外观 1:1**：v3 已 70 parity / 15 open；剩余是 Atlas References、file preview 表头、skill body、What's New、compute 三项、settings OAuth 等。
- **功能 1:1**：Share/fork/results/pipeline/settings/Atlas/MJFF 已上线；科学审查标 n/a。
- **上线（开店）**：不是“再写几个组件”，而是 4 个决策 + 全量 CI + 发布/回滚/kernel/商业化。
- 当前不能宣称完成；目标保持 active。
