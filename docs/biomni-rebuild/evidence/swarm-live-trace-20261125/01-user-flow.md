# 交付物 1 · 用户流程图（实测节点带证据编号）

图例：`[S]` 官方说明支持 · `[R1]/[R2]/[R3]` 三份回放实测 · `[F]` 当前前端代码 · `[X]` 未验证（需自己账号）
证据编号对应 `r1-trace.md`（E01–E30）、`r2-trace.md`（26 条编号证据）、`r3-trace.md` 与 `README.md`。

```mermaid
flowchart TD
  A["新建任务 / 输入目标<br/>[R3] idx2"] --> B["Run options 打开 Swarm<br/>[S] 官方：Run options 菜单"]
  B --> C["澄清问题（可跳过=交给系统代选）<br/>[R1] idx47/49 delegation · [R2] idx18 4问 · [R3] idx13 4问"]
  C --> D["EnterPlanMode<br/>[R1] idx6/8 · [R2] idx6/8 · [R3] idx6/8"]
  D --> E["ExitPlanMode → plan_review<br/>status=pending, plan_markdown 24.7k~26.9k 字符<br/>[R1] idx13"]
  E --> F{"用户选择"}
  F -->|"plan_feedback 自由文本"| G["改写计划 → 再次 ExitPlanMode<br/>[R1] idx14 → idx19（24,725 → 24,896 字符）"]
  G --> E
  F -->|"plan_approval：Approved"| H["开始执行<br/>[R1] idx23 · [R2] idx28 · [R3] idx23"]
  H --> I["根会话写 execution_trace/PLAN.md + SWARM.json<br/>[R1] idx10/150 · [R2] idx21 · [R3] idx16"]
  I --> J["start_child_task 扇出成员<br/>[R1] idx31 循环起 10 个系统任务 · [R2] 每轮 10 · [R3] 5 提案"]
  J --> K["频道事件流 started/finished/note/question<br/>[R1] 2380 条 · [R3] 18 条"]
  K --> L{"运行中出现阻塞？"}
  L -->|"平台上限：树级 500"| M["批准后二次澄清 + AskUserQuestion<br/>[R1] idx44/47 → 代选 → Edit CONVENTIONS.md idx50"]
  M --> J
  L -->|"成员缺产物 / 需要恢复"| N["父→子 question 追讨<br/>[R2] 3 条：'result.json is missing. Resume…'"]
  N --> K
  L -->|"正常"| O["子→父 note 上报<br/>[R1] 801 条 note"]
  O --> P["父会话合并：脚本 glob + json.load + 排名<br/>[R1] idx145 build_atlas.py · [R2] idx74/86 merge"]
  P --> Q["用户中途指令<br/>[R3] idx91 '只要一份整合 PDF'"]
  Q --> R["负责人回执并改交付物<br/>[R3] idx94 承诺 → idx286 产出 PDF（此前是 HTML）"]
  R --> S["Results 落盘<br/>[R1] 104 项 · [R2] 13 项 · [R3] 7 项"]
  S --> T["刷新 / 换设备重开<br/>[X] 未验证：计划、成员、轨迹、产物能否逐层恢复"]
```

## 节点级证据表

| # | 节点 | 类型 | 证据 | 备注 |
|---|---|---|---|---|
| 1 | Run options 开关 | `[S]` | 官方："Open **Run options** and turn on **Swarm**" | 开关的具体控件名与套餐门槛未在当前构建找到文案（前端 chunk 检索无 `Run options` 直出） |
| 2 | 澄清问题 | 实测 | r2 idx18 四问（任务/评估/规模/预算）；r3 idx13 四问（广度/深度/演化/数据库） | 问题带 `options[{label,description}]`，第 4 问常是"预算，都记你账上，继续吗" |
| 3 | 放弃选择权 | 实测 | r1 idx49 `{"blocking": false, "status": "delegated", ...}` | 负责人随后自选方案并**记录假设**，不阻塞 |
| 4 | 计划卡 | 实测 | 三份回放各 1–2 个 `plan_review`，`review_type="plan_mode_exit"` | 字段：`status / review_type / title / plan_markdown` |
| 5 | 计划修订 | 实测 | r1 idx13→19；diff 只有 2 处但语义关键 | v1：9 个 aspect **顺序**启动、基因在 genetics 返回后转达；v2：9 个 aspect **全并行**启动、返回即转达 |
| 6 | 批准 | 实测 | 用户消息 `message_kind="plan_approval"`，正文 "Approved. Please start from this plan." | `plan_review.status` 仍是 `pending`，**不能用它判批准** |
| 7 | 计划落盘 | 实测 | `execution_trace/SWARM.json` = `{tasks:[...]}`，与 API `swarm_plan` 同构 | **计划是一个文件，不是表** |
| 8 | 扇出 | 实测 | r2：plan `task:R<n> Idea count:10` → 10 个 session 名 `R<n> Idea: <slug>` | 命名约定 `<plan name>: <suffix>`；11-03 的"后缀配对"算法解释了下游连线 |
| 9 | step 不落成员 | 实测 | r2 12 step / r3 5 step+1 decision 均无 session | 节点数 = Σ`count`（kind=task） |
| 10 | 频道 | 实测 | `GET /swarm/channel?before=` → `{messages,has_older}` | `kind ∈ {started, finished, note, result, question}` |
| 11 | 成员互发 | 实测 | **peer=0 / 2550 条** | 只有父子方向；"共享发现"= 子上报父、父转发下一子 |
| 12 | 追讨缺失产物 | 实测 | r2 三条 `question`："Your task shows completed but round2/01-…/result.json is missing. Resume…" | 说明"完成"状态与"产物齐备"是两件事，需要校验 |
| 13 | 上限处置 | 实测 | r1 idx44/47/50 | 批准后被平台推翻 → 二次澄清 → 改 `CONVENTIONS.md` → 重记 plan（`{"nodes": 110}` 重写） |
| 14 | 合并/排名 | 实测 | r1 idx145 自写 `build_atlas.py` 读成员 `kg.json`；r2 idx74 起 glob 各轮 `result.json` 汇总 CSV | 汇总**永远是父会话用脚本做**，不是某个"汇总成员" |
| 15 | 中途干预 | 实测 | r3 idx91 用户改交付物 → idx94 回执 → idx286 PDF | 干预绑定**整个 run**，未见绑定到某个成员 |
| 16 | 产物检查 | `[S]` + 实测 | 官方称"every agent's steps open to check"；公开回放只能看成员**消息 + todo** | 成员工具步骤不公开 |
| 17 | 刷新恢复 | `[X]` | 未验证 | 公开回放是一次性 `GET /`（含 `messages`）+ 并行取 `results`/`tree`/`channel`；在线会话的重载行为未测 |
