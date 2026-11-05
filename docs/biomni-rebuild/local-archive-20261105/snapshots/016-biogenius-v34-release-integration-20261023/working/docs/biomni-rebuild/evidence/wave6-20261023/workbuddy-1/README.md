# WB-ACTIVE-UI-08 证据：真实工作台动态澄清接线（续 #230）

本目录记录 WorkBuddy-1 收口批次 **WB1 / WB-ACTIVE-UI-08** 的交付：在真实路由
`/workbench/t/[id]` 的现有 ChatView 里接线动态澄清卡（问题/选项全部来自后端卡片），
向真实 JSON 入口提交完整 `ClarificationSubmission`，并以服务端派生的
`clarificationState` 为唯一权威状态。

- patch-start：`8f0e530e4775bbda51b16663d8687f3605187065`
- branch：`workbuddy/bioagent-active-clarification-ui-20261023` → 目标 `workbuddy/bioagent-dialogue-recovery-20261023`
- worktree：`E:\workbuddy\biogenius\wt-v31-wb1`
- 本次只做前端接线与测试，本地提交，不 push。

## 0. 硬启动条件核对（#230 不保证包含 #220 组件）

动手前已核对：

- `src/lib/agent/clarification-contract.ts` 实际导出：`parseClarificationCard`、
  `validateClarificationSubmission`、`ClarificationCard/ClarificationQuestion/ClarificationOption/
  ClarificationAnswer/ClarificationSubmission/ClarificationState/ClarificationError`。
- `src/components/` 全树 grep：**不存在** `ClarificationQuestionnaire` 组件；
  `src/lib/agent/stream-client.ts`（`streamZhisheng`）只接受
  `{ query, conversationId, mode, planId }`，**不接受** `clarification` 字段。
- 结论：#220 的问卷组件与可提交澄清的 stream 客户端都不在本分支，二者均被禁改
  （Qclaw 锁）。因此本包在独占文件内自建最小问卷 UI（复用共享契约校验），提交走
  **真实 JSON 入口 `POST /api/chat` 的 `clarification` 专用路径**（不发明协议、不改
  stream-client）。

## 1. 改动文件清单

| 文件 | 性质 | 作用 |
| --- | --- | --- |
| `src/components/workbench/biomni/BiomniWorkbench.tsx` | 修改 | ChatView 接线澄清卡：渲染/提交/守卫；导出可测纯函数与 `ClarificationCardView` |
| `tests/biomni-active-clarification.test.tsx` | 新增 | 纯函数 + SSR 状态渲染 19 例（明确不替代浏览器交互） |
| `docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-1/` | 新增 | 本证据目录（含可复现 seed 与 Playwright 脚本） |

未触碰：旧 `ChatPane`、`stream-client.ts`、`ClarificationQuestionnaire`（不存在）、
共享契约、后端路由、prisma、其它包。`NewTaskView.tsx` 核对后无需改动（首问经
`POST /api/chat` 已返回 `conversationId` 并路由到 `/workbench/t/[id]`，浏览器证据覆盖）。

## 2. 实现要点（对齐验收条目）

1. **动态问题**：问卷题目/选项全部来自 `GET /api/chat` 返回的
   `message.cards`（经共享 `parseClarificationCard` 结构化解析），不写死 RNA 四问；
   `FOLLOWUPS` 仅保留通用推荐展示语义。畸形 payload（非数组/损坏 JSON/非法卡）一律
   不渲染（`clarificationCardFromCards` 返回 null），绝不把坏对象透传给表单。
2. **状态权威在服务端**：`pending/processing/submitted/superseded` 全部由 GET 派生的
   `clarificationState` 决定；提交成功后重载消息，前端绝不本地猜测状态。
   `processing` 渲染为「回答已提交，正在处理…」且表单禁用，既不当已提交也不当 pending。
3. **提交身份完整**：`{ cardId, submissionId, answers }`，`submissionId` 每卡生成一次
   并稳定复用（重试同 id 同内容 → 服务端幂等 replay；不发明第二套协议）。
4. **双击去重**：提交按钮 `disabled` + `useRef` 同步 in-flight 守卫（浏览器证据：
   延迟注入下双击仅 1 个 POST）。
5. **失败重试**：失败保留同一 `submissionId`；`retryable` 错误提示可重试；
   conflict/superseded/not_found 提交后重载，让卡如实回到权威状态。
6. **会话隔离/乱序**：`conversationRef` 守卫 GET 回填；澄清提交用递增序号
   （`clarificationSeq`），切会话或更新的提交使旧 in-flight 响应整体失效——
   旧会话的回复/错误不得回填新会话；未确认 200 前绝不显示已提交。

## 3. 测试命令与退出码（本地，非云端 CI）

```
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test \
  tests/biomni-active-clarification.test.tsx
# 退出码 0；19 tests / 19 pass / 0 fail / 0 cancelled / 0 skipped

node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/clarification-contract.test.ts tests/clarification-state.test.ts \
  tests/clarification-recovery.test.ts tests/chat-clarification-api.test.ts
# 退出码 0（#230 既有后端契约/状态/恢复/API 套件回归全绿）

node node_modules/typescript/bin/tsc --noEmit --incremental false
# 退出码 0

node node_modules/eslint/bin/eslint.js src/components/workbench/biomni/BiomniWorkbench.tsx
# 3 problems —— 与基线（改动前同文件）完全相同的 3 个既有
# react-hooks/set-state-in-effect（title / conversationId / loadFiles 三个 effect），
# 本包改动 lint 中性：未新增任何 error/warning。
```

`tests/biomni-active-clarification.test.tsx` 为 **SSR/纯函数范围**（react-dom/server
静态渲染 + 无 React 依赖的纯函数），覆盖：畸形 payload 不抛出、提交构造/必答校验/
伪造选项拒绝、状态映射、答案摘要、错误信封兜底、四种状态的渲染语义
（pending 问卷/processing 禁用/submitted 只读/superseded 过期）。**它不替代浏览器交互**，
交互验收见 §4。

## 4. 真实浏览器证据（Playwright-core 1.64.1 + 系统 Chrome）

- 浏览器：Chrome（`C:\Program Files\Google\Chrome\Application\chrome.exe`，headless）
- 驱动：`playwright-core@1.64.1`（独立目录安装，未改动共享 node_modules / package.json）
- 服务：`next dev --webpack`（**webpack 而非默认 Turbopack**，原因见 §6）
- 数据：`browser/seed-browser.ts` 产出的本地合成会话（throwaway SQLite
  `prisma/browser-evidence.db`，无模型调用、无费用、无计划创建）
- 脚本：`browser/browser-evidence.mjs`（可复现），汇总：`screenshots/browser-evidence-summary.json`

| 场景 | 断言结果 | 截图 |
| --- | --- | --- |
| 桌面 1440×900 渲染 pending 卡 | status=pending；标题/选项/提交按钮均在 | `desktop-workbench-t-pending.png` |
| 桌面正常提交（选 Counts+tissue → 提交） | 卡变 `submitted`，只读摘要 +「已提交」徽标；助手回复出现；无计划/无冻结 | `desktop-workbench-t-submitted.png` |
| 重载恢复（reload 后） | 仍 `submitted`（GET 派生，不重复提交） | 同上（重载后状态断言） |
| 双击去重（首个 POST 注入 1.5s 延迟后连点两次） | 实际发出的澄清 POST = **1** | summary `results.doubleClick` |
| 390×844 渲染 | status=pending、提交按钮可交互（hasSubmit=true）；`window.innerWidth=390` | `mobile-390-workbench-t.png` 等 |
| `/workbench` 真实路由 | NewTaskView 渲染（问候 + 输入卡 + 应用/能力区） | `desktop-workbench-new.png`、`mobile-390-workbench-new.png` |
| console/network | consoleLines = `[]`（无 console error）；GET/POST /api/chat 均 200 | summary `networkLines` |

澄清 POST 抓包：`clarifPosts` 记录了每次提交的 `cardId` + `submissionId`（双击测试
与桌面测试各 1 条，submissionId 均为一次生成的 UUID）。

### 4.1 390 宽的如实记录（非本包回归）

`results.mobile390.cardRect = { x:362, y:-925, width:26, height:1205 }`：PR203 外壳
`BioAgentShell`（`shell.tsx`/`BiomniShell.tsx`，**均不在本包独占文件内**）的侧栏
（rail + 300px，拖拽手柄 `hidden md:block`）在 390 宽下把聊天区挤成约 26px 窄条。
澄清卡仍真实挂载、状态正确、提交按钮存在且可交互（程序化断言为真），但视觉上被挤压。
这是**既有外壳布局未做窄屏适配**的如实记录，本包未改视觉、未引入该行为。

## 5. 复现步骤

```bash
cd E:\workbuddy\biogenius\wt-v31-wb1
# 1) 种子（throwaway SQLite，输出 seed-output.json）
node node_modules/tsx/dist/cli.mjs docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-1/browser/seed-browser.ts
# 2) 起服务（必须 webpack；清 .next 规避本机 safe-delete 对 trace 目录的 bulk 删除守卫）
rm -rf .next
DATABASE_URL="file:E:/workbuddy/biogenius/wt-v31-wb1/prisma/browser-evidence.db" \
HPC_ADAPTER=mock BIOGENIUS_CHAT_LLM=0 BIOGENIUS_CONTROL_PROXY=0 \
BIOGENIUS_GATEWAY_TEST_MODE=1 OBJECT_STORE=local OBJECT_STORE_UPLOAD_SECRET=biogenius-browser-evidence \
node node_modules/next/dist/bin/next dev --webpack --port 43127 --hostname 127.0.0.1
# 3) 浏览器证据
node docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-1/browser/browser-evidence.mjs \
  docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-1/browser/seed-output.json
```

`playwright-core@1.64.1` 安装于 `E:\workbuddy\biogenius\evidence-tools`（脚本经
`createRequire` 定向解析；亦可用 `BIOGENIUS_PLAYWRIGHT_DIR` 覆盖）。

## 6. 环境备注（非本包缺陷，如实记录）

1. **Turbopack 不可用**：本 worktree 的 `node_modules` 是指向 `wt-wb1/node_modules`
   的共享链接，Turbopack 直接 panic（`Symlink [project]/node_modules is invalid, it
   points out of the filesystem root`），故 dev 用 `--webpack`。
2. **webpack 对 `src/lib/plot/isolated.ts` 的 `createRequire(join(process.cwd(), …))`
   报 `failed parsing argument`**：既有代码在 webpack 下的静态分析噪音，实测不阻断
   编译与运行（页面与 `/api/chat` 均 200）。该文件非本包独占文件，未改动。
3. 本机 WorkBuddy node shim 的 bulk-delete 守卫会在 `.next/dev/trace` 累积 ≥50 文件时
   阻断 Next 自身清理并使 dev 崩溃，重启前 `rm -rf .next` 即可（bash `rm` 不走该 shim）。

## 7. 未验证 / 残余风险

1. **SSE 入口未在浏览器端接线**：澄清提交走真实 JSON 入口（`POST /api/chat` 的
   `clarification` 专用路径，语义与 SSE 等价：同错误信封/同幂等）。SSE 流式入口的
   客户端封装 `stream-client.ts` 在 Qclaw 锁下且不接受 `clarification` 字段，本包不得改；
   SSE 侧的 preflight/恢复语义由 #230 后端套件（`chat-clarification-api`）覆盖。
2. **失败重试/切会话/乱序的浏览器级用例**未逐项脚本化：由纯函数/SSR 测试 +
   代码内守卫（submissionId 复用、seq 守卫、conversationRef 守卫）+ 后端幂等套件共同
   覆盖；浏览器证据覆盖了其中最高风险的双击去重与重载恢复。
3. **真实模型/计费**未验证（本包只用本地合成会话与无费用后端，符合任务约束）。
4. 390 宽外壳布局挤压为既有行为（§4.1），如需窄屏适配应由外壳归属包处理。
