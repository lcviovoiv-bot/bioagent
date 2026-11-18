# Atlas 两个子态：target_detail 与 2×2 View（2026-11-18 第二轮）

对象：`https://biomni.phylo.bio` 的 `target-atlas-v2`
采集时间：2026-11-18 15:53–16:08（+08:00）　会话：`sess_5e006a2c9e85`（proj_8c9b116ac5）
证据：`docs/biomni-parity/evidence/apps/atlas-substates-20261118.json`、`atlas-detail-*.png`

---

## 1. 结论（七条，都可指到证据）

| # | 结论 | 证据 |
|---|---|---|
| 1 | 一次 app 启动只发 **1 条** `app.query`：`POST /v2/apps/target-atlas-v2/app-query`，body `{session_id, sql}` | `atlas-net-20261118.jsonl` 中 POST 计数 = 1 |
| 2 | 该 SQL **13,126 字符**，响应 **7,735,661 B**，sha256 `e27bc163…` | `atlas-live-payload-shape-20261118.json` |
| 3 | `target_detail` 与 `2×2 View` 是**同一份 payload 上的客户端路由**：进详情、切 2×2、改坐标轴，全程 **0 新请求** | 最后一次网络请求停在 15:56:56，此后 8 分钟 0 请求 |
| 4 | 仓库快照 `[0]` 的 SQL 与线上**逐字相同**，data 的 sha256 与线上响应**完全一致** | 快照 7,735,661 B / `e27bc163…` == 线上 |
| 5 | 快照 `[1][2]`（PSEN1 / APP profile，合计 **4.24 MB**）在本次全部路径中**从未被请求** | 三次交互 + 重试后仍只有 1 条 POST |
| 6 | 桥接还有**第四种态**：请求超时 → `Phylo app request timed out` 错误页 → Retry 可恢复 | `atlas-detail-3-timeout.png` / `atlas-detail-4-after-retry.png` |
| 7 | 22 个疾病态合计 **182.2 MB / 3,833 行**；仓库现有有效覆盖只有 AD 一个（7.38 MB） | `atlas-disease-census-20261118.json` |

一句话：**577 条 `archived-app` 不是 577 个数据缺口，而是 1 条 SQL + 1 条文件代理 + 一组客户端路由；真正的缺口只剩「22 个疾病要 182 MB」这一条策略题。**

---

## 2. 怎么进去的（第一轮只到 dashboard，这轮补上两条路径）

| 态 | 路由 | 进入方式 | 是否取数 |
|---|---|---|---|
| dashboard | `/dashboards/ad.html` | `/new?app=target-atlas-v2` 自动落地 | 1 条 `app.query` |
| target_detail | `/targets/{GENE}.html?ind={disease}` | 点表格里的 `a.gene-link`（如 APP / APOE） | **0**（懒加载资源除外） |
| 2×2 View | `/dashboards/ad.html?view=2x2` | dashboard 顶部 `button.scatter-btn`，或详情页 `a.profile-nav-btn` | **0** |

三个细节，复刻时会对不上：

1. app 不是独立页面，是任务会话右侧的**面板标签**。`sessionStorage['phylo-task-tabs']` 里存的 `appConfig` 是
   `{appId, s3Prefix:"apps/target-atlas-v2", entryPoint:"dist/index.html", currentFile:"dist/index.html"}`。
2. 详情页导航是 `data-discover` 的客户端路由，**href 不是真实 URL**；直接访问 `/targets/APP.html` 无意义。
3. 2×2 与 dashboard 是**同一个 HTML**，只差 `?view=2x2`；两边共用疾病/蛋白类筛选器，2×2 额外有 Swap axes 与点着色图例。

---

## 3. 数据契约：一条 SQL 撑起三个态

```
POST https://api.phylo.bio/v2/apps/target-atlas-v2/app-query
Content-Type: application/json
{"session_id":"sess_…","sql":"WITH selected AS (\n SELECT d.* FROM diseases d\n WHERE lower(coalesce(d.dashboard_profile_parameter,d.profile_parameter,d.code))=lower('ad')\n), …"}
```

响应：

```json
{"columns":["json_build_object"],
 "rows":[{"json_build_object":"{\"disease\":{…},\"scoring_policy\":{…},\"diseases\":[…],\"metrics\":[…],\"rows\":[…]}"}]}
```

内层对象结构（线上实测）：

| 键 | 形态 | 说明 |
|---|---|---|
| `disease` / `diseases` | obj:22 / arr:22 | 疾病清单，参数是 `lower('ad')` 这种 code |
| `metrics` | arr:344 | 全部列定义（权重、来源、分组） |
| `rows` | **arr:147** | 靶点行；dashboard 表格就是它 |
| `annotations` | arr:441 | 靶点注释 |
| `target_page_genes` | arr:2,163 | **详情页基因全集**：AD 的 147 行全部在内，其余为其它疾病/靶点页 |
| `representative_assets` | arr:48 | 竞争格局里的代表资产 |
| `genetic_assessments` | arr:0 | 本次为空（结构在、数据空） |

这条 SQL 的尾部显式聚合了 `representative_assets` 与 `target_page_genes` —— 所以详情页不需要第二次查询。**这是复刻的关键点：不是"详情页用另一条 SQL"，而是"详情页的数据被预聚合进了 dashboard 的 payload"。**

### 与仓库快照的逐字节比对

`public/bioagent-apps/atlas/app-query-data.json`（12,016,643 B，3 条快照）：

| # | SQL 长度 | 与线上 SQL | data 大小 | data sha256 与线上 |
|---|---:|---|---:|---|
| 0 | 13,126 | **相同** | 7,735,661 | **一致** `e27bc163…` |
| 1 | 14,422 | 不同（PSEN1 profile 模板） | 2,485,773 | 不一致 |
| 2 | 14,418 | 不同（APP profile 模板） | 1,752,656 | 不一致 |

结论：**Atlas 的数据层已经对齐，缺口在"运行时能不能把这条 SQL 命中"**，而不是"有没有数据"。
两条 profile 快照属历史遗留（更早的 bundle 可能有独立 profile 查询），当前 bundle 不再发它们 —— 但不建议现在删，先确认 MJFF 侧是否共用同一模板族。

---

## 4. 两个子态的结构指纹（供后续 diff，不靠肉眼）

### target_detail

| 项 | APP（`/targets/APP.html?ind=ad`） | APOE（`/targets/APOE.html?ind=ad`） |
|---|---:|---:|
| 分区数 | 10 | **11** |
| 表格 | 14 | 16 |
| 表格行 | 161 | 279 |
| 链接 | 465 | 878 |
| 多出的一节 | — | `rna-expression-atlas`（Differential Expression） |

稳定分区（两者都有）：`summary / genetics / expression-baseline / reactome-pathways / ad-cellxgene / ad-published-atlas / competitive-landscape / safety / literature / gaps`。
即**分区集合随靶点变化**，复刻不能按固定模板写死；页面标题形如 `APP` + 副标题 `amyloid beta precursor protein`。

### 2×2 View

| 项 | 实测 |
|---|---|
| 下拉框 | 4 个：Disease(22) / Protein Class(12) / 纵轴(32) / 横轴(32) |
| 散点 | SVG `circle` 77 个（**不是** 147，默认筛选后只剩有分的） |
| canvas | 0（纯 SVG，可被 DOM 断言） |
| 改纵轴 → Surface Protein | 0 新请求，点重新布局 |
| 图例 | Point colour — therapeutic direction：Inhibit / Activate / Unclear / Limited Coverage |

---

## 5. 文件代理契约（第一轮只记了 `app.query`，这条是新增）

```
GET /v2/files/apps/{slug}/files/{path}/preview?template_prefix=app-releases/{slug}/{release}/files
→ {"download_url":"https://files-prod-0.s3.us-west-2.amazonaws.com/app-releases/…"}
```

实测走过的 path：`dist/index.html`、`dist/assets/index-ClxJF_0i.js`、`dist/assets/style-DMVSIxvf.css`、`source/public/fonts/*`、`source/public/infographics/lowres/APP_alzheimers-rationale-20260929.webp`。

前端侧对应 `postMessage` 里的 `{type:"phylo-app-request", operation:"app.getFileUrl", payload:{path}}`；我方 `app-bridge.ts` 第 193 行已有该分支 —— 但单位是"有没有实现"，本轮没验"路径与 template_prefix 是否逐字对得上"。这是下一轮该测的点。

---

## 6. 缺口量化：22 个疾病态 = 182 MB（这条把「要录多少」变成硬数字）

把 `lower('ad')` 换成其余 21 个 `dashboard_profile_parameter`，逐个重放同一条 SQL 模板，全部 200：

| 疾病 | 负载 | 靶点行 | 疾病 | 负载 | 靶点行 |
|---|---:|---:|---|---:|---:|
| NSCLC | 14.79 MB | 324 | RCC | 8.13 MB | 166 |
| CKD | 10.60 MB | 215 | AD | 7.38 MB | 147 |
| DCM | 10.41 MB | 230 | PDAC | 6.75 MB | 131 |
| UC | 10.10 MB | 220 | Gastric | 6.71 MB | 130 |
| HF | 9.95 MB | 207 | SJO | 6.49 MB | 140 |
| RA | 9.84 MB | 216 | CRC | 6.03 MB | 116 |
| CD | 9.70 MB | 209 | MS | 5.27 MB | 105 |
| SLE | 9.68 MB | 210 | PSP | 4.65 MB | 93 |
| IPF | 9.61 MB | 204 | FTD | 4.28 MB | 84 |
| IHD | 9.58 MB | 205 | VAD | 3.99 MB | 79 |
| COPD | 9.39 MB | 207 | | | |
| ALS | 8.90 MB | 195 | | | |

**合计 22 个疾病 / 3,833 行 / 182.2 MB**（单条 3.99–14.79 MB，均值 8.28 MB）。

三个推论：

1. `metrics(344)`、`diseases(22)`、`target_page_genes(2,163)` 在每个疾病负载里都**完全相同**；只有 `rows / annotations / representative_assets` 变。冗余度很高，全量存 JSON 是浪费。
2. 仓库现有 12.0 MB 快照 ≈ 全量的 **6.6%**，其中 4.24 MB 还是永远不会被请求的 profile 模板 —— 有效覆盖只有 AD 一个疾病（7.38 MB）。
3. 若按"每个疾病存一份快照"的路线补齐，仓库要背 182 MB；按"快照只保 AD"则另外 21 个疾病态全部 `fail-closed`（前端会显示 `The data could not be loaded.`）。**这是 Atlas 目前最大的一处明确缺口，且是策略选择而不是工程难题。**

顺带一个异常：`annotations` 只有 AD 有（441 条），其余 21 个疾病全是 0。不是解析失败——同一段解析代码在 AD 上拿到了 441。

---

## 7. 对账本的改写

| 账本口径 | 本轮之前 | 本轮之后 |
|---|---|---|
| `archived-app` 577 条靠什么 | 「6 个 iframe 页 × 一套导航脚本」 | 1 条 SQL（已逐字节对齐）+ 1 条文件代理 + 3 条客户端路由 |
| Atlas 的 `app.query` 覆盖 | 5 条快照 / 2,413 候选 / 2,408 未录制 | dashboard 模板 **1 条即够**；profile 模板 2 条为历史遗留 |
| `target_detail` / `2×2` 是否算"未验证" | 未验证 | **已验证**（结构指纹 + 0 请求证明），可移出未验证集合 |

不建议直接改 `STATUSES` 统计，因为"已验证的是**上游行为**，不是我方运行时"；把这两条记为 `full（上游侧已验证，我方待运行时确认）` 会污染六态语义。更稳的做法是给账本加一列 `side: upstream | ours`，本轮填 upstream。

---

## 8. 边界

| 边界 | 说明 | 解除条件 |
|---|---|---|
| 疾病态只做了**取数**，没做**交互** | 22 个疾病的 SQL 全部跑通并测了体积，但只有 AD 在浏览器里点过界面 | 换 `?ind=` 参数即可，每个疾病 1 次导航 |
| 只点开 2 个靶点 | APP / APOE，不能代表 147 个的分区差异 | 批量：对 `target_page_genes` 2,163 条做抽样 |
| 未做我方运行时对照 | 我方是否能用快照命中这条 SQL，本轮没测（另一条线在测我方登录面） | 在我方环境打开 Atlas，看是否落到 "The data could not be loaded." |
| 超时态是**诱发**的 | 由连续点击/滚动导致前端路由请求超时，非稳定复现 | 需要构造可复现的慢桥接（例如 devtools 限速） |
| 未做像素比对 | 2×2 散点位置、字号未与旧录制比 | 有旧 DOM 快照（`docs/biomni-rebuild/evidence/rea-apps-20261027/dom/`）可 diff |

---

## 9. 证据清单

| 文件 | 大小 | 内容 |
|---|---:|---|
| `evidence/apps/atlas-substates-20261118.json` | 6,928 B | 本轮全部结构化结论（路由/契约/指纹/快照比对/错误态） |
| `evidence/apps/atlas-net-20261118.jsonl` | 45 KB | 网络录制原始流：20 条请求 + 9 条响应体 |
| `evidence/apps/atlas-live-payload-shape-20261118.json` | 682 B | 线上响应指纹（bytes / sha256 / 形状计数） |
| `evidence/apps/atlas-appquery-post-20261118.json` | 13.5 KB | `app-query` 请求体原文（session_id + 13,126 字符 SQL） |
| `evidence/apps/atlas-detail-1-target.png` | 148 KB | APP 详情首屏 |
| `evidence/apps/atlas-detail-2-scatter.png` | 162 KB | 2×2 视图（散点 + 轴选择器 + 图例） |
| `evidence/apps/atlas-detail-3-timeout.png` | 92 KB | 超时错误态 |
| `evidence/apps/atlas-detail-4-after-retry.png` | 209 KB | Retry 后恢复 |
| `evidence/apps/atlas-detail-1-target.json` | 41 KB | APP 详情页 DOM 文本 + 可交互元素 |
| `evidence/apps/atlas-disease-census-20261118.json` | 3.8 KB | 22 个疾病的负载/行数/资产数总账 |
| `evidence/apps/atlas-disease-batch0.json` ~ `batch2.json` | 1.1 / 1.0 / 0.7 KB | 分批原始测量 |
| `evidence/apps/atlas-ftd-payload-shape-20261118.json` | 458 B | FTD 负载指纹（用于证明 metrics/pages 恒定、rows 变化） |

复跑命令（本机端口 9333 的 headed Chrome，已登录 profile）：

```bash
export NO_PROXY=127.0.0.1,localhost
node scripts/drv.mjs nav 'https://biomni.phylo.bio/new?app=target-atlas-v2'
node scripts/netrec.mjs out.jsonl 5          # 录制 app-query 与文件代理
node scripts/fr.mjs eval '...'               # iframe 内取路由与结构指纹
```
