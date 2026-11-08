# 应用 IA（信息架构）盘点：109 页

> 之前只用了 settings / workspaces / files 少数页面；本篇是 109 页的整体结构与壳层统计。

## 1. 页面构成

| 类型 | 数量 |
|---|---:|
| `/skills/skill_*` 技能详情 | 99 |
| `/files` 云盘变体（含 published / previewFile） | 3 |
| `/projects/proj_…` 与 tasks | 2 |
| `/new`、`/skills`、`/pipelines`、`/settings`、`/workspaces/new` | 5 |
| **合计** | **109** |

## 2. 壳层（每页都有的部分）

所有页面共享同一个工作区外壳：

- 顶部：`项目` / `技能` / `流水线` / `帮助` + 项目切换（`CL PROJECT`）+ 搜索 `Ctrl+K`
- 左侧：Quick Tasks 任务轨道（按相对时间排序：`1d/2d/1w/2w ago`）
- 主区：当前页面内容
- 云盘：`User uploads` / `Published results`

**覆盖率**：Quick Tasks / 云盘 / 搜索在 107/109 页出现；`Target Atlas (beta)` 与 `MJFF T2T Parkinson's Atlas` 在 87 页出现（任务轨道里的条目，不是页面功能）。

## 3. 空态与使用痕迹

| 观察 | 页数 | 含义 |
|---|---:|---|
| "No published results yet. Drag results here to publish them." | 96 | 该账号从未发布过结果；Published results 是**拖拽发布**交互 |
| 有发布内容 | 0 | 无 |

任务轨道里的真实条目（跨页重复出现）：

```
Loss-of-Function Constraint Analysis (2d)
Sarek Variant Calling Pipeline Setup (2d)
WES Variant Calling and Analysis Report (2d)
Gene Constraint Analysis Report (2d)
Analyze gene expression data (2w)
Explore a GEO dataset (2w)
Target Atlas (beta) (1d)
MJFF T2T Parkinson's Atlas (1d/2d/1w)
Data Analysis Complete Pipeline (3d/5d)
REA private pkg dump (2w)
What can Biomni help me with? (2w)
```

说明：账号有持续使用（含 `REA private pkg dump` 这类自建任务），但**没有走发布/分享路径**。

## 4. 关键页面

**`/settings`**（1,336 字符）：账户 / 个人资料 / 工作区 / 个性化 / Projects / 团队 / 用量与账单 / 数据 / 连接器 / 外部集成 / 隐私；免费档、每日用量 0%、2h1m 重置、$100 升级 Pro、账单抬头可改。

**`/workspaces/new`**（690 字符）：Team 名称 → 月付 $100/seat 或年付 $83.34/seat（$1,000/seat/yr）→ 学术 $50/seat → 付款；成员创建后邀请。

**`/files`**（3 个变体）：`drive=project-drive`、`projectId=`、`view=published`、`previewFile=`；预览是查询参数驱动，可深链。

**`/pipelines`**（215 字符）：流水线目录页；点击"运行"跳到 `/new?pipelineName=…&pipelineRevision=…`，不是直接执行。

**`/new`**（811 字符）：中文欢迎语 + 模型档（自动/Standard）+ "我在自动扩展的机器上运行您的分析" + BIOMNI APPS 入口（MJFF T2T、Target Atlas）。

## 5. 结论

1. **IA 是"工作区壳 + 任务轨道 + 画布"**，技能市场是壳内的一个 hub，不是独立产品。
2. **发布/分享是唯一没被使用的主路径**：96/109 页显示空态，说明该账号的产物停留在"任务结果"层，没有进入 Published results。
3. **中文界面 + 英文任务名**：UI 文案本地化，但任务标题、技能名、流水线名保持英文——与 101 条技能全部英文命名一致。
4. **没有发现新的顶层模块**：与历史轮次的 12 条路由清单一致，新增只有 `/settings`、`/workspaces/new` 两个页面级入口。

## 6. 复现

```powershell
python extract_round2.py   # data/app-ia.csv：109 页的 route/chars
```
