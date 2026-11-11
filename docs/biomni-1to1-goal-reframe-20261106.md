# 目标重构：Biomni 1:1 全量复刻（从内到外）

日期：2026-11-06  
生产：`48d55b48` / `U8vJn2WKP6B1HZwtQjLtR`  
严格：`9c2a5e60`，tsc 0

## 0. 不可谈判的约束

1. **唯一参照**：`biomni.phylo.bio` 的抓包页面/DOM/交互 + 上游 `biomni.agent.a1`。
2. **逐字逐色**：文案、颜色、入口、状态、间距、圆角、字体全部粘贴式对齐。
3. **唯一允许差异**：BioAgent 页面背景保持 `#fff`。
4. **禁止占位**：不用近似、假成功、假数据、翻译改写、额外设计。
5. **外部服务保留真实入口与错误**：GPU/数据湖/Stripe/科学审查等，要么真实调用，要么精确 fail-closed 或明确 n/a。
6. **机器可读**：manifest + 逐页验收 + 测试 + 截图/DOM 证据。
7. **全部通过才算完成**：任一 P0 未闭合，不得宣称 1:1。

## 1. 完成定义（Definition of Done）

必须同时满足 6 组门：

| 门 | 完成条件 |
|---|---|
| A 页面/控件 | 110/110 页无未解释 partial/stub/absent；998 controls 全部有状态与动作 |
| B 功能 e2e | 每个按钮、菜单、弹窗、loading/empty/error/success、API、SSE、持久化都有真实链路 |
| C 内核 | a1.py `generate → execute`、`<think>/<execute>/<solution>`、无产品轮数上限、500 步上限、真实 provider |
| D 工具/沙箱 | 224 tool.matrix + 40 audit 全对齐；bwrap/cgroup/no-network；R 内核 |
| E 像素/DOM | 1680 light + 390 mobile；逐页 pixel diff + DOM 几何；只允许背景 #fff |
| F 发布 | main 合并、生产 flag、迁移、监控、回滚演练全部通过 |

## 2. 从内到外的五层目标

### L0 内核层（最内）

- `biomni.agent.a1` 的 generate/execute 图
- token 级 thinking、execute、solution
- 提示词与工具选择
- 224 工具矩阵、40 audit、fail-closed
- Python/Bash/R 持久会话与 bwrap 沙箱
- 真实模型 provider、超时/取消/重试
- 生产 flag：`BIOGENIUS_A1_KERNEL`、Tianhe R flags

### L1 契约层

- API：130 文件 / 155 methods / 128 guarded
- SSE：a1 / reply / cards / done / error
- 持久化：Conversation/Message、ShareLink、UserProfile/Preference、Connector、Integration、User.email、jobs、files
- 状态机：plan、clarification、executor、todo/notes

### L2 组件层

- BiomniShell / 60 rail / 320 sidebar / 537 chat / 439 dock
- 颜色 token：`#e5e96d` primary、`#2a2622` fg、`#f7f6f2` card、`#dddad5` border
- 字体、圆角 `.5rem`、16px root、Georgia headings
- 所有 loading/empty/error/success 组件

### L3 页面/流程层

- 110 页：任务、结果、文件、计算、技能、流水线、设置、分享、应用
- Atlas / MJFF：detail、genetics、expression、2×2、weights
- Start、What's New、pricing、billing 404
- 998 controls 的 hover/disabled/active/aria

### L4 发布/运营层

- main / release 分支 / tag
- 生产部署、迁移、回滚、磁盘、监控
- 合规与商业化（若收费）

## 3. 当前基线

### 3.1 页面

| 状态 | 页数 |
|---|---:|
| parity | 65 |
| partial | 17 |
| stub | 3 |
| divergent | 13 |
| absent | 0 |
| n/a | 12 |

缺口 **20**；已收口 90。

### 3.2 Manifest

`1,615 rows`  
full 121 / partial 811 / missing 552 / fail-closed 131  
api.route 155 / tool.matrix 224 / ui.control 998 / ui.page 110

### 3.3 工程门

- strict tsc 0
- integration tsc 0
- api-route-smoke 3/3
- full key suite 61/61
- A1 中文流 200，0 parse_error
- 生产主路由 8/8 200
- 部署脚本：磁盘守卫、release 保留、sha256、BUILD_ID、Prisma generate

## 4. 已完成（按层）

### L0

- 长 think-only：500 轮
- A1 事件流、token thinking
- 52 offline tools + 113 fail-closed
- owner-thread ChatSessions、bwrap、timeout eviction

### L1

- ShareLink、fork、settings 12 方法、email、org、jobs
- SSE 全事件

### L2

- shell/rail/sidebar/chat/dock 几何
- panel 四态、W0、390 抽屉
- 颜色/字体 token

### L3

- Share / fork / copy
- results 网格/下载全部/排序
- pipeline launch
- settings profile/privacy/connectors/integrations/email
- Atlas detail + genetics + expression
- MJFF detail
- file preview / CSV / Full Screen
- What's New 3 页
- Start 三张能力卡
- 6 个技能正文
- compute 三 tab 真实 jobs
- billing 404 n/a、science review n/a

### L4

- strict 分支/tag、PR #484
- 生产部署、磁盘修复、回滚备份
- 集成树

## 5. 未完成（严格按阻塞度）

### P0-1 发布路径

- PR #484 `CONFLICTING`：main 与 strict 历史无关
- 需要决策：替换 main / release 分支 / strict-only
- force-push 必须明确授权

### P0-2 A1 kernel 生产 flag → **已完成**

- `BIOGENIUS_A1_KERNEL=upstream` 已开
- GCP 内核已接真实 DeepSeek
- 执行走 worker `/v1/chat/a1/exec`，保留 bwrap 沙箱
- 服务开机自启；真实 execute/observation/solution 实测通过
- 记录的是原型 unit `a1-kernel-proto.service`。`deploy/a1-kernel/` 的正式 unit 仍是未安装草案（见该目录 README）

### P0-3 20 页残留

- settings OAuth（1）
- help 菜单缺 3 项
- task 菜单位移
- pipeline skill steps / files 体积
- compute machines / jobs 耗时/日志/下载
- results list 类型/大小
- 其余 partial/stub

### P0-4 验收证据

- 逐页 pixel diff 未自动化
- 390 全页截图未归档
- 工具矩阵 552 missing / 811 partial 未全量实测
- R 内核 flag 未开

## 6. 执行顺序（建议 Wave）

1. **Wave 0 决策**：main 策略、kernel provider、OAuth 凭据、n/a 口径。
2. **Wave 1 发布真相**：PR 合并/重建；kernel 金丝雀；部署回滚演练。
3. **Wave 2 20 页收口**：按上面 P0-3 逐项，页面 audit 到 0 未解释缺口。
4. **Wave 3 内核/工具**：224 tools、40 audit、R、沙箱真实执行。
5. **Wave 4 证据**：pixel/DOM diff、390、e2e、性能/错误码。
6. **Wave 5 冻结**：manifest/checklist 全绿，打最终 tag。

## 7. 需要用户决策

1. main 是替换、release 分支，还是 strict-only？
2. A1 kernel 是否接真实 provider？用哪家/哪把 key？
3. 连接器 OAuth 是否提供 GitHub/Linear 等 client id/secret？
4. 科学审查、Stripe 是否维持 n/a？
5. 20 页残留是全做 parity，还是允许部分标 n/a？

## 8. 结论

- 外观/功能已从 60 页缺口收敛到 20 页。
- **不能宣称“从内到外全部复刻完成”**：main、kernel、像素证据、20 页仍未闭合。
- 目标保持 active；以上 6 组门全部通过后才允许 complete。
