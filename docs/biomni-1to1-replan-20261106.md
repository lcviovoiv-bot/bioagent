# Biomni 1:1 复刻 · 目标梳理与重新制定（2026-11-06）

## 1. 唯一目标

以 **biomni.phylo.bio 抓取页面/DOM/交互** 与 **上游 biomni a1.py** 为唯一参照，对 BioAgent 做粘贴式复刻：

- 外观：页面、组件、文案、颜色、字体、间距、状态（loading/empty/error/success）逐项对齐。
- 功能：交互、API、SSE、持久化、提示词、工具、沙箱逐项对齐。
- 唯一允许差异：BioAgent 页面背景色保持 `#fff`。
- 不允许：近似、翻译改写、占位、假成功、把 partial 标成 full。

## 2. 验收层级

| 层级 | 内容 | 通过条件 |
|---|---|---|
| L1 页面 | 110 个抓取页 | 每个 slug 有路由/组件；像素或 DOM diff 记录 |
| L2 组件 | 998 个可见控件 | 每个控件有实现、文案、状态、测试 |
| L3 功能 | API/SSE/持久化 | 契约测试 + e2e；错误码/重试语义一致 |
| L4 内核 | a1.py / A1 循环 | 上游 kernel 可运行；think/execute/solution 语义一致 |
| L5 工具 | 224 matrix + 40 audit | 可离线实现或有精确 fail-closed；无假占位 |

## 3. 当前事实基线

- 生产：VERSION `ad6a0c9f`，BUILD_ID `kvYUDrfu0KvjDcilLI5UI`。
- 严格分支：`feat/biomni-a1-strict-20261105`，HEAD `95ef8556`。
- manifest：1,598 行；full 121 / partial 713 / missing 633 / fail-closed 131；open 1,346。
- 页面审计：110 页；parity 25 / partial 54 / stub 4 / divergent 21 / absent 2 / n/a 4；缺口 60，已收口 50。
- 工具：offline mirrors 52；fail-closed 113；tool.matrix 0 missing。
- 测试：tsc 0；settings+skills 31/31；Atlas 12/12；MJFF 4/4；A1/API/UI 关键套件 57/57；worker 110。
- 生产验证：`/workbench`、`/workbench/apps/target-atlas`、`/workbench/apps/mjff`、`settings/profile` 200；A1 中文请求 18,827 a1 帧、0 parse_error、正常 done。

## 4. 已完成（可验收）

- Biomni 主题：`#fff` 背景、lime primary、parchment card/border、16px root、Georgia 标题。
- 默认单列：rail 60 + sidebar 320 + chat + right dock；计划卡点开双列。
- 390px：sidebar 抽屉，chat 不被裁切。
- 落地页英文：`BIOMNI APPS` / `EXPLORE BIOMNI CAPABILITIES` / Start / Skill / Browse all capabilities。
- W0：Ctrl+K、查看全部、折叠面板、rail 控件。
- Atlas/MJFF：应用壳、Dashboard、2×2、Column Weights、Target Detail、MJFF Profile。
- A1：长 think-only 不再 2 轮截断；上游 kernel 原型 GCP 验证 normal/cancel/timeout。
- W5：4 个 chat route + 12 个 SSE 帧契约；非法 JSON 400。
- Settings：profile/privacy/connectors/integrations 真实 API + 生产迁移。

## 5. 剩余缺口（按用户影响排序）

1. 分享：创建分享链接未落库，无撤销/复制状态。
2. 计算：worker-0 / 1/0/0/0 仍为渲染常量；machines/jobs/runs 未接真实数据。
3. 右栏：待办/结果/计算/笔记的 loading/empty/error 状态不完整。
4. 科学审查：Approach/Materials/Hallucinations/Limitations 四段、Show traces/Expand all 未实现。
5. 流水线：无“运行此流水线”、无输入/输出契约。
6. 账单：无月/年方案卡；Stripe/Phylo 为已知产品分叉。
7. 结果：无网格视图、下载全部禁用、排序仅时间。
8. 技能：92 条已补齐，但详情正文仍有 Evidence Tier/Resource Identity 外的差异。
9. 文件：预览缺表头开关、大小/时间列。
10. 设置：团队/自定义连接器仍有未接线动作。
11. 像素/DOM：Atlas 子状态、暗色、390 展开态尚未做浏览器级 diff。
12. main：主分支历史与严格分支分叉，尚未完成最终全量 CI 合并。

## 6. 重新制定的执行波次

### Wave A（先收口，1-2 天）

- 分享落库 + 撤销/复制状态。
- 计算面板 machines/jobs/runs 真实数据 + 空态/错误态。
- 右栏四 tab loading/empty/error。
- 科学审查四段与 Show traces/Expand all。

退出：page audit 的 top 1-4 关闭；新增契约测试；生产 e2e。

### Wave B（页面收口）

- 流水线运行入口/IO 契约。
- 结果网格/下载/排序。
- 文件预览列与表头开关。
- 团队/自定义连接器动作。
- 账单月/年卡（标注产品分叉）。

退出：110 页中 parity/divergent 达到 90+；absent 0；stub 0。

### Wave C（严格验收）

- Atlas/MJFF 全部子状态像素/DOM diff（1680/390，light）。
- 暗色仅作为可选，不纳入抓包 1:1。
- A1 kernel 生产 flag 金丝雀；失败回滚。
- main 全量 CI + 部署回滚演练。
- manifest 重生成，所有 full 必须有测试名。

退出：L1-L5 全绿；0 个无证据 full；生产 flag 可一键回滚。

## 7. 治理规则

- 每个改动独立 worktree；禁止多代理直接改同一工作树（本轮已发生 W2/W3 未提交混入，已用 stash 隔离）。
- 先测试后提交；失败测试不得进生产。
- 页面状态以抓包 PNG/iframe DOM 为准；没有抓包的状态标 `n/a`，不发明。
- 生产部署必须记录 VERSION/BUILD_ID/回滚点。
- 每周只认 manifest + page audit 的数字，不认口头“完成”。

## 8. 结论

外观 1:1 已到“可用且接近抓包”的阶段；功能 1:1 仍差分享、计算、右栏状态、科学审查、流水线、账单等后端能力。当前不应宣称完成，目标继续保持 active。
