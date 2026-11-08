# APP_DIFF 纠偏与点击巡览

## 1. "96 changed" 不能用：基线塌陷的证据

`biomni-full-audit-20261107/app/APP_DIFF.json` 的口径是：

| 指标 | 值 |
|---|---:|
| 计划/成功 | 109 / 109 |
| 原始 sha unchanged / changed | 0 / 105 |
| chrome 规范化 unchanged / changed | 9 / 96 |
| new | 4 |
| missing | 0 |

把这 105 条的**基线哈希去重**，只剩 **13 个不同值**：

| 基线长度 | 出现次数 | 说明 |
|---:|---:|---|
| 1,092 字符 | 79 | 同一个空壳页被当成 79 个不同 skill 的基线 |
| 40,512 字符 | 18 | 技能**列表页**被当成 18 个 skill 详情页的基线 |
| 40,509 字符 | 2 | 同上（差 3 字符） |
| 1,144 / 1,138 / 0 | 3 | 零散 |

按体量变化分（98 个 skill 详情）：新页 >2× 基线 **65** 条，<0.5× **20** 条，其余 13 条接近。也就是说，"变化"主要是**抓取完整度在空壳/列表/全文三态之间跳动**，不是产品改了 96 个页面。

**可用的真实增量只有 3 条新页面**：`/settings`、`/workspaces/new`、`/projects/proj_8c9b116ac5`。

### 根路径伪新增

`new` 里的 `https://biomni.phylo.bio/` 与 `files?drive=project-drive` 页面的 sha256 完全相同：

```
738e49b4d7bfbbec89dfd6c4bbbe727ab6b04a1fc3bd2a723fb353595ff5ad2d
```

即根路径被重定向到云盘页，不是新页面。`new` 实际为 3。

**截图层面同样成立**：`app/shots/new.png` 与 `app/shots/files__drive_project-drive.png` 的 SHA-256 也完全相同：

```
71b078626b156f641fce90c2b99680d3ad6cf9bbb9c38662f9cc9fa15e8feb25
```

文本 + 截图双重同源，可以确定是同一个页面的两次命名。

## 2. 点击巡览（2026-11-08）

| 指标 | 值 |
|---|---:|
| captures / clicks / unique URLs | 43 / 57 / 19 |
| skipped（blocked） | 15 |
| logged_in | true（无凭据落盘） |

**路径**：`/new` → `/skills` → `/pipelines` → 项目任务会话 ×3 → `/settings` → `/workspaces/new` → 再 2 个会话 → `/files`（预览两个 CSV）→ 项目首页/任务列表 → 3 个 skill 详情。

**15 次 blocked 全部落在写操作**：

| 动作 | 次数 |
|---|---:|
| 新建任务 | 13 |
| 添加文件 | 2 |

也就是说，巡览覆盖了"看"，完全没覆盖"建"：**新建任务 → 选模型 → 填输入 → 提交 → 计费确认** 这段仍是空白。这与历史矩阵里"需要额度/付费"的边界一致，但此前没有人把它和"点击巡览的 blocked"对上。

### 两条深链（可直接还原引导话术）

```
/new?pipelineName=fetchngs&pipelineRevision=1.13.0&pipelineUrl=nf-core%2Ffetchngs
&prompt=Help+me+run+fetchngs+(nf-core%2Ffetchngs,+revision+1.13.0)+on+my+data.+Use+the+curated+pipeline+guide,
+ask+me+for+the+required+inputs+and+analysis+goals,+and+confirm+the+configuration+before+submitting+the+run.
```

```
/new?prompt=Help+me+build+a+custom+Nextflow+pipeline+using+pipeline-from-analysis.+Ask+me+about+my+analysis
+or+notebook,+input+data,+desired+outputs,+and+validation+level,+then+guide+me+through+the+plan+for+approval.
```

两条都要求"先问清输入/目标、确认后再提交"，说明产品默认不自动执行；`pipelineRevision` 进入 URL，说明流水线版本是可寻址的一等参数。

### 真实数据

- 项目 `proj_8c9b116ac5`（CL PROJECT），任务含 `MJFF T2T Parkinson's Atlas`、`Target Atlas (beta)`、`WES Variant Calling`、`REA private pkg dump`
- 云盘预览 `airway_metadata.csv`、`airway_rawcounts.csv`（`previewFile=` 参数驱动，可深链）

## 3. 对既有结论的影响

| 既有说法 | 修正 |
|---|---|
| "应用 96 个页面发生变化" | 基线塌陷导致，真实可用增量是 3 个新页面 |
| "4 个新页面" | 根路径为伪新增，实际 3 个 |
| "点击巡览覆盖主流程" | 只覆盖浏览路径；建任务/上传被 blocked，主流程未覆盖 |

## 4. 复现

```powershell
$d = Get-Content app\APP_DIFF.json -Raw | ConvertFrom-Json
@($d.changed) | Group-Object chrome_sha256_old | Sort-Object Count -Descending | Select-Object -First 5 Count,Name
(Get-FileHash app\pages\files__drive_project-drive.txt -Algorithm SHA256).Hash
```
