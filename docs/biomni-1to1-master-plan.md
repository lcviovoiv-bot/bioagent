# Biomni 1:1 复刻总目标与验收计划

重新制定于 2026-11-05。目标不再是“参考 Biomni 风格”，而是 **从内到外粘贴式复刻**。

## 唯一参照

1. Biomni Lab 抓取页：`_ui_capture/pages/index.json`（102 个条目）、对应 HTML/PNG。
2. 上游 Biomni：`upstream/biomni`（0.0.8，a1.py / tool / env_desc）。
3. Stanford A1 Gradio 页：`upstream/biomni/biomni/agent/a1.py` `launch_gradio_demo`。
4. 抓取 DOM 内联 CSS/文字为布局、字号、间距、颜色、文案的唯一来源。

## 允许的唯一差异

- **页面背景色保持 BioAgent**（白色/现有背景）。
- 其余颜色、字体层级、间距、边框、圆角、图标、文案、入口、交互、路由、API、SSE 事件、错误码、工具签名、提示词全部按 Biomni 原样。
- 不翻译 app 内英文；不发明中文替代；不新增“优化”组件；不做近似占位。

## 已完成（保留并纳入验收）

| 项 | 状态 |
|---|---|
| strict `<think>/<execute>/<observation>/<solution>` 循环 | 完成，生产 81/GCAT 验证 |
| SSE a1 事件、compact 持久化、replay | 完成，49 个流测试 |
| 持久 Python / Bash 沙箱 | 完成，GCP bwrap 验收 |
| 天河 R 4.5.3 + ggplot2/ragg/svglite + DESeq2/edgeR/limma | 完成，yhbatch 7287133 |
| 18 个 offline tools + 真实 bwrap 验收 | 完成 |
| 工具 catalog / capability boundary | 完成，9 个 missing_dependency 已 gate |
| worker 加固（auth/TE/CL/timeout/eviction） | 完成，168 tests |
| 双列执行器 + 默认单列 + PlanTraceCard | 已实现，待按 Biomni 主题/文案复验 |
| 上游 a1.py kernel adapter + turn/SSE 契约 | 代码在 main。`strictA1Transport()` 优先选择显式启用的内核，否则 `BIOGENIUS_AGENT_PROTOCOL=biomni-a1` 选择 TS loop。两者均未启用时为 `off`。`deploy/a1-kernel/` 的正式 unit 是部署草案 |

## 未完成（本次目标的范围）

### A. UI 逐页 1:1

- 默认 task 页：rail + 项目/任务侧栏 + 单列聊天 + 右侧 待办/结果/计算/笔记 + composer。
- 计划/轨迹卡点击才开双列；关闭回单列。
- Biomni 主题：foreground `hsl(30 10% 15%)`、primary `hsl(62 74% 67%)`、card/sidebar `hsl(48 24% 96%)`、border `hsl(40 10% 85%)`、link `hsl(55 65% 38%)`、radius 0.5rem、serif display。
- 所有 shell 文案按 capture：PROJECT / Quick Tasks / Tasks / New task / Cloud Drive / User uploads / Published results / Help / 搜索；rail 保留 项目/技能/流水线。
- settings 六个 tab、skills、pipelines、files、whats-new、pricing、overlays（cmdk/project/model/share/layout）逐页对照。
- Target Atlas / MJFF T2T app 页：左聊天 + 右 app，表头/筛选/分页/heatmap/页脚逐字母。

### B. 内核 1:1

- 以 `biomni.agent.a1.A1` 为唯一执行内核（不是 TS 重写）。
- 保留上游 graph/parser/execute 语义；聊天 SSE/持久化只做 transport adapter。
- 无 plan/approval/pre-freeze。
- Python/Bash/R 持久会话按上游语义；R 走天河 job/session。
- token 级 thinking/observation；错误/取消/超时与上游一致。

### C. 工具与数据 1:1

- 264 项 matrix 逐项：能离线复刻的全部复制；GPU/数据湖/外部服务保留入口与上游精确失败语义。
- `biomni.tool` 全模块/函数、`tool_registry`、env_desc、data lake manifest、prompt 模板全部对齐。
- 不再用“近似工具”替代。

### D. API/契约 1:1

- 路由、请求/响应字段、SSE 事件名/顺序、错误码、鉴权、session 语义与 Biomni 对齐（BioAgent 既有兼容层可保留，但不得改变外部语义）。

### E. 验收

1. `biomni-parity-manifest.json`：每个页面/组件/文案/颜色/API/工具一行，含来源文件与状态。
2. 页面：1440/390 Light/Dark 截图 + DOM/像素 diff；默认/点击态都过。
3. 内核：upstream A1 真实 turn、SSE、持久会话、取消/超时。
4. 工具：逐项测试；fail-closed 项验证精确报错。
5. 独立 worktree：tsc、A1/worker/UI 测试全绿。
6. 生产 flag 上线，真实 smoke，回滚点保留。

## 执行顺序

1. UI 主题/文案/默认单列（当前最高优先）
2. Target Atlas / MJFF 1:1
3. a1.py kernel 接生产（flag）
4. 工具 parity 批量补齐
5. API/契约对齐
6. manifest + 全量验收 + 部署



## 功能层 1:1（外观之外）

外观对齐只是第一层。功能必须逐入口、逐状态、逐数据契约对齐；不是“有类似按钮”。

### 功能域清单

| 域 | 必须复刻的入口/行为 |
|---|---|
| Shell / 导航 | rail 项目/技能/流水线；项目切换；任务搜索/新建；云盘 User uploads/Published results；帮助；账户菜单；Cmd-K；布局；分享；Transfer |
| Task 会话 | 创建/切换/重命名/删除任务；发送/停止；流式回复；clarification；plan 卡；executor 开关；todo/results/compute/notes；文件预览/下载；branch new task；ask in new task；review；点赞/点踩/复制 |
| Chat 状态 | loading / streaming / empty / error / aborted / replayed / disabled / retry；取消后状态；断线重连 |
| Plan / 执行 | 计划卡点击展开执行器；每轮 thinking/execute/observation/solution；代码复制；observation 折叠；失败 observation；超时；取消 |
| Results | list/grid；sort；filter；refresh；collapse；home；download menu（All as ZIP、Execution Trace）；folder open；file preview |
| Compute | machines / background / jobs / runs 四 tab；help；mute；job 提交/取消/日志/状态；空态 |
| Files / Drive | upload（多文件/进度/失败）；published results；preview；download；delete；folder |
| Skills | 列表/详情；新建/导入；pipeline from analysis；overview/files；validation；skill picker |
| Pipelines | fetchngs/rnaseq/sarek/scrnaseq/chips 等列表/详情；运行；校验；版本 |
| Apps | Target Atlas（beta）/ MJFF T2T；tab；breadcrumb；filters；Column Weights；2×2 View；heatmap；target detail/genetics/expression；pagination；close |
| Settings | profile/personalization/team/connectors/integrations/privacy/billing；usage/coupon/upgrade/portal |
| Auth / Billing | 登录/注册/退出；SMS；套餐/订阅/发票/钱包/usage points；权限错误 |
| API / SSE | 每个 route 的方法、请求/响应字段、错误码、SSE 事件名/顺序/终止帧、鉴权、session 语义 |
| 持久化 | conversation/message/cards/a1Events/thinking/plan/run/file/session 的字段与回放 |
| 工具 / 沙箱 | 264 项 matrix；tool_registry；env_desc；data lake manifest；GPU/数据湖/外部服务的精确失败语义 |
| A1 内核 | 上游 a1.py graph/parser/execute 为唯一内核；持久 Python/Bash/R；无 plan/pre-freeze；token 事件 |

### 状态矩阵（每个入口都要过）

`default / hover / focus / disabled / loading / empty / error / success / aborted / retry`

### 验收方式

1. 每个功能域一行 manifest：reference（capture/DOM/源码行）、BioAgent 文件、状态、测试。
2. 页面：截图 + DOM diff；交互：Playwright/CDP e2e；API：契约测试；工具：逐项 oracle。
3. 任何“类似/近似/暂不支持”都必须标 missing，不能算完成。
4. 外部服务不可用时，必须复现 Biomni 的入口和精确错误/禁用态，不得隐藏入口或换文案。

## 分层完成定义

- **L1 外观**：布局/文案/颜色/字体/间距 1:1。
- **L2 交互**：每个按钮、菜单、tab、弹窗、快捷键可用且状态一致。
- **L3 数据**：请求/响应/持久化/回放字段一致。
- **L4 内核**：a1.py + 工具 + 沙箱语义一致。
- **L5 验收**：页面 diff + e2e + 契约 + 工具矩阵 + 生产 flag。

只有 L1-L5 全部通过，才叫“从外观到任何功能”的复刻完成。

## 完成定义

只有 manifest 全部通过、页面 diff 在阈值内、a1.py 为生产内核、工具/失败语义逐项对齐、独立 worktree 与生产验证都通过，才标记完成。任何“差不多/参考风格/近似实现”都不算完成。
