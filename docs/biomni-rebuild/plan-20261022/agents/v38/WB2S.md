# WB2S — 工作台批准到终态真实页面闭环

状态 assigned_awaiting_ack；不代表已运行。owner WorkBuddy-2。

代码 base `ed69b479b2dee221a89ad72c3563339f1bdc5dbf`；分支 `workbuddy/bioagent-v38-wb2s-20261024`；PR base main。

目标：复用既有批准、SSE、取消、报告和 ZIP API，在同一工作台走完整研究运行操作。

独占文件（禁止整目录扩大）：

- `src/components/workbench/biomni/BiomniWorkbench.tsx`
- `src/components/workbench/ResearchRunPane.tsx`
- `src/lib/agent/runtime-client.ts`
- `tests/browser/v38-runtime-ui/`
- `tests/runtime-workbench-flow.test.tsx`
- `docs/biomni-rebuild/evidence/v38-20261024/WB2S/`

验收：

- 无数据先动态澄清，已回答项目只追问缺项；澄清、草稿与明确批准分离，不能聊天自动扣费或启动。
- 浏览器真实登录后批准/取消/重载/断线续传/终态报告下载；切会话和迟到响应不串 run。409/503/unknown 可见，禁止展示虚构成功。
- 真实 A1 环境未放行时验收 blocked UI；允许隔离 HTTP fixture 验证 UI 协议，但必须与真实执行证据分开。

最终集成门禁：WB1S, WB5S。可以在冻结契约上并行开发；集成验收须主控发布包含前置包的新 SHA，不准自行拼装兄弟分支后宣布完成。

共同规则：申领需回执 owner/绝对 worktree/分支/完整 base SHA/独占文件；不覆盖其他 agent 改动。先读 56/58 总令及 SOURCE.lock。194 官方源文件已逐项核对，不重复搬源码。依赖可按用户授权安装，禁止隐式下载大型模型/数据。仅隔离本地测试，禁止真实 SSH/HPC、生产库、付费模型和外部通知。commit 包含 [skip ci]；允许 push/开 PR，主控精确 SHA 复审后串行合 main。不得提交账号、密码、cookie、数据库或凭据。failed/blocked/pending 必须保留；fixture 不等于真实 A1 或科学结果。
