# Biomni 1:1 Acceptance Checklist — 2026-11-06

Production: `122e5f50` / `5mp2Tb4SGRRZQeu4_i38D`  
Strict: `306912b2`（A/C 授权文档）  
Integration: `7e8c4148`

| # | 验收项 | 结果 | 证据 |
|---:|---|---|---|
| 1 | 110 页逐页审计 | **PASS（按 A/C 授权口径）** | parity 80 / partial 0 / stub 0 / divergent 13 / absent 0 / n/a 17；13 divergent 与 17 n/a 均由用户 2026-11-06 明确接受，不等于像素 1:1 |
| 2 | 998 个 ui.control | **PARTIAL** | manifest ui.control 998；full/partial 见 manifest |
| 3 | 页面像素/DOM diff | **FAIL（未通过）** | 98/110 直接路由截图已 diff；<5% 仅 3 页、5–10% 7 页、10–20% 10 页、20–40% 56 页、40%+ 22 页；弹窗/菜单状态尚未自动打开。见 PIXEL-DIFF-20261106.md |
| 4 | API 路由清单 | **PASS** | 130 files / 155 methods / 128 guarded / 27 public；api-route-smoke 3/3；API/chat/SSE targeted 89/89 |
| 5 | SSE 事件 | **PASS** | a1/reply/cards/done/error；A1 中文流 200，0 parse_error，done；sse-response + api-sse 89/89 |
| 6 | 持久化契约 | **PASS** | Conversation/Message、ShareLink、UserProfile/Preference、Connector、Integration、User.email；settings 25/25 |
| 7 | A1 提示词 | **PASS** | a1-capabilities 52 offline + 113 fail-closed；prompt 14.8–15k |
| 8 | 工具矩阵 224 | **PASS（E fail-closed）** | 用户 2026-11-07 选 E；224 tools；module import 19/23（真实模块 19/20，bioimaging 旧 nnunet API）；importable 167/224；binaryComplete 221/224；blocked 216；runnable 0 / validated 0；缺口 fail-closed 记录于 FAIL-CLOSED-20261107.md |
| 9 | tool.audit 40 | **PASS** | manifest 40 rows |
| 10 | A1 内核 12 | **PASS** | 生产 flag upstream；真实 DeepSeek；a1.py generate→execute；execute/observation/solution 实测 |
| 11 | R 内核 4 | **PARTIAL** | kernel.r 4 rows；Tianhe R flags 未开 |
| 12 | 沙箱行为 | **PASS** | bwrap/cgroup v2/no-network；owner-thread ChatSessions；timeout eviction；sandbox + a1-sandbox targeted 89/89 |
| 13 | 独立 worktree | **PASS** | strict / integration / W0 / atlas / mjff 分支 |
| 14 | 生产 flag | **PASS** | main 已替换为 strict；BIOGENIUS_A1_KERNEL=upstream；kernel 开机自启 |
| 15 | tsc | **PASS** | strict exit 0；integration exit 0 |
| 16 | 单元/集成测试 | **PASS** | full key suite 61/61、worker offline 110 |
| 17 | 生产路由 | **PASS** | /, /workbench, atlas, mjff, settings, pipelines, new, share 200 |
| 18 | 部署/回滚 | **PASS** | deploy-next-release.sh：磁盘守卫、release 保留、sha256、BUILD_ID、Prisma generate |
| 19 | 科学审查四段 | **PASS（功能）** | /api/science-review 真实 DeepSeek；Approach/Materials/Hallucinations/Limitations；写回 payload；抓包无打开态 DOM，外观按四段实现 |
| 20 | 支付（微信/支付宝） | **PASS（真实付款）** | 微信 4500000571202611067589103774、支付宝 2026110622001497611416368115 均查询为 SUCCESS；钱包 19199→19399；两条 recharge 已入账 |

## 结论

- **PASS**：API/SSE/持久化/提示词/tool.audit/沙箱/测试/路由/部署
- **PARTIAL**：页面、控件、pixel diff、工具矩阵、A1/R 内核
- **FAIL**：生产 kernel flag、main 合并
- **N/A**：科学审查抓包无 DOM；科学审查功能已 PASS
- **FAIL**：Stripe 缺凭据

因此当前**不能**宣称“1:1 全部通过”；目标保持 active。
