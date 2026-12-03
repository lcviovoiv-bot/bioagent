# 图谱/内嵌应用快照缺口盘点（构建 f5463530，2026-11-24）

> 说明：本项原本派给 `graph-audit`，该 agent 因本机代理（127.0.0.1:7890）TLS 故障失败。数据已在故障前落地到本地，本报告由 lead 基于落地数据 + GCP 实测完成，未使用任何推测数字。

## 一、快照目录的实际内容

`GET /bioagent-apps/atlas/app-query-index.json`（574 B）：

```json
{"version":1,"algorithm":"fnv1a32/16+len","files":[
  {"path":"d/ad-5d5af6f5.json","kind":"dashboard","fp":"5d5af6f5","len":12741,"hash":"fa82a4c6","bytes":7307260},
  {"path":"p/APP-4cd6c7d3.json","kind":"target","fp":"4cd6c7d3","len":13351,"hash":"fe35911c","bytes":1649102},
  {"path":"p/PSEN1-04f4bf47.json","kind":"target","fp":"04f4bf47","len":13355,"hash":"a3766e60","bytes":2337571}
]}
```

**索引里就是 3 条**：1 个 dashboard + 2 个 target（APP、PSEN1）。

本地包 `public/bioagent-apps/atlas/` 与之一致：`d/` 1 个文件、`p/` 2 个文件，全仓 atlas 下共 5 个 json（含 `app-query-data.json` 12 MB 与 index 本身）。

## 二、实测访问行为（在 GCP 上执行）

| 路径 | 状态 | 大小 |
|---|---|---|
| `/atlas/app-query-index.json` | 200 | 574 B |
| `/atlas/d/ad-5d5af6f5.json` | 200 | 7 748 964 B |
| `/atlas/p/APP-4cd6c7d3.json` | 200 | 1 767 280 B |
| `/atlas/p/PSEN1-04f4bf47.json` | 200 | 2 500 401 B |
| `/atlas/p/FOOBAR-00000000.json`（构造的不存在快照） | **404** | 16 198 B（404 页 HTML） |
| `/mjff/app-query-data.json` | 200 | 719 194 B |

即：**缺快照的候选，其详情请求直接 404**，不是空骨架、不是一直 loading。这与「缺口在数据层」的判断一致。

## 三、206 这个数：无法从现有数据复现

报告里的「两个图谱合计 206 个详情候选，只有 3 份匹配快照，缺 203 份」，其中 203 = 206 − 3，口径自洽。但 **206 本身在我方数据里算不出来**：

- 我方 index `files` 数组只有 3 条；
- atlas 数据里可见的实体规模远大于 206：`target_page_genes` 2 163 条、`diseases` 22 条、`publications` 227 条、`metrics` 344 条；
- MJFF 的 `targets` 是 **229** 条。

三者都不等于 206。最合理的解释是：**206 是参考站 `app-query-index.json` 里的快照条目数**，我方只打包了其中 3 条。但这需要向报告作者确认口径，我不硬凑这个数。

## 四、MJFF 与 atlas 的结构差异（重要）

- **MJFF 不需要逐条快照**：全部 229 个 targets 连同 `genetic_results` 64、`expression_results` 48、`publication_evidence` 35、`therapeutic_programs` 3 都在**单个** `app-query-data.json`（719 KB）里。MJFF 侧不存在「203 份缺快照」的问题。
- **atlas 是逐实体快照**：每个 target 一个 `p/<GENE>-<fp>.json`（1.7–2.5 MB），每个 dashboard 一个 `d/<id>.json`（7.7 MB）。atlas 侧才是缺口所在。

所以「203 份缺口」如果成立，指的必然是 atlas 的 target 快照，而不是两个图谱合计。

## 五、结论

1. 实有快照 **3 份**（1 dashboard + 2 target），访问均 200；缺的请求返回 **404**。
2. 「206 / 3 / 203」这组数里，**3 已确认**，**203 的量级方向成立**（atlas 逐实体快照确实只落了 2 个 target），**206 无法复现**，需向报告作者确认口径。
3. 补缺口是**数据层工作**，不是前端：前端包与参考站逐字节相同，前端请求的是 `p/<GENE>-<fp>.json`，缺文件就是 404。
4. 单份 target 快照 1.7–2.5 MB，若真要补 203 份，量级约 350–500 MB。这需要合法的数据来源，**不建议**从参考站私有接口抓取（前序已判定为死路）。

## 六、未做的事

- 没有点开每一个候选详情做视觉核验（agent 失败前只留下 3 张截图）。上表的 404 结论来自接口实测，足以定性，但没有逐页截图证据。
- 没有评估补数据的具体来源与成本，只给了量级。
