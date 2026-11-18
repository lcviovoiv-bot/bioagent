# 22 疾病态取数策略：体积解剖、重复度与方案取舍

采集日：2026-11-18 ｜ 样本：上游 `POST /v2/apps/target-atlas-v2/app-query` 逐疾病实测 22 条
所有字节数为本机实测（Python 3.13 / Node 22 `zlib`），脚本与命令见 §8。

---

## ① 一句话结论

**payload 的 87.8% 是 `rows`，所谓"恒定块"只占 9.6%；真正的大头不是跨疾病重复，而是每行内部的冗余（`metric_values` 是 `profile` 的精确派生，`metric_annotations` 里 1.49 MB 只有 87 个不同字符串）。**
推荐 **S2 单疾病懒加载 + S3 无损瘦身（T1/T2 两级）**，分三步落地，每步都能单独上线：

| 步 | 动作 | 首屏（brotli） | 数据改动 | 代码改动 |
|---|---|---:|---|---|
| 0 | 现状 | 478 KB | — | — |
| 1 | **拆文件**：dashboard 与 2 条详情快照分开，详情点开再取 | **214 KB（−55%）** | 无 | `app-bridge.ts` ~40 行 |
| 2 | **T1/T2 瘦身**：删 `metric_values`（可由 `profile` 精确重建）+ `metric_annotations` 字典化 | **172 KB（−64%）** | 6.99 → 3.89 MB raw | build 脚本 + `rehydrate()` ~60 行 |
| 3 | **常量块共享**（22 疾病都带同一份 684 KB 的 metrics/diseases/tpg） | 22 份合计 5.29 → 4.09 MB | 191 → 95 MB | 合并逻辑 ~20 行 |

gzip 口径：现状 1.85 MB → 步 2 后 310 KB（−83%）；首屏 CPU 从"外层 parse ~22 + 内层 parse ~40–45 ≈ 61–69 ms（桌面）"降到"回包 stringify ~21 + 帧内 parse ~20 ≈ 41 ms"。

**2 s 结论**：步 1–3 后首屏数据 220 KB brotli，但 bundle JS 本身 200 KB brotli（冷启动合计 423 KB）——5 Mbps 稳（~1.0 s），2 Mbps 临界（~2.0 s），1 Mbps 进不去。
**不采用 S1**（22 份一个包，首屏 4.1–5.1 MB brotli，6.6 s 起，190 MB 单文件在移动端无法解析）；**S4 不可用于首屏**（上游库查询本身 2.1–13.9 s，且我方没有现成通道，需新建接口，见 §4）。
**可行性关键**：S1/S2/S3 全部在父页面的 `app-bridge.ts` 内完成，混淆过的 `index-ClxJF_0i.js` 一行不用改（它只发 `app.query`、只 `JSON.parse` 我们回的字符串）。

---

## ② payload 体积解剖（AD 实测）

### 2.1 三种口径，差 10.6%

| 口径 | 字节 | 说明 |
|---|---:|---|
| 网络 body（census 记的 `bytes`） | 7,735,661 | payload 被当字符串塞进外层 JSON，每个 `"` 转义成 `\"` |
| 内容（标准分隔符 `, ` / `: `） | 7,308,921 | 去掉转义膨胀 |
| 内容（minify，无空格） | **6,992,931** | 我们实际要存储/传输的形态 |

转义膨胀实测：payload 内双引号 416,578 个 → **+5.96%**；分隔符空格再 **+4.52%**。我方 `public/bioagent-apps/atlas/app-query-data.json` 把三条 payload 各自存成**字符串**（AD 那条 7,307,260 字符，原样保留上游的默认分隔符），整文件 12,016,643 B；重存为 minify 约 11.5 MB（−4.5%），压缩后无差别，只影响仓库体积。

### 2.2 顶层字段

| 字段 | 类型/条数 | minify 字节 | 占比 | gzip | brotli | 跨疾病是否恒定 |
|---|---|---:|---:|---:|---:|---|
| `rows` | 147 | 6,141,183 | **87.82%** | 1,232,778 | 156,227 | 变 |
| `metrics` | 344 | 660,853 | 9.45% | 60,225 | 41,485 | **结构同、字节不同**（见 3.1） |
| `annotations` | 441 | 152,370 | 2.18% | 14,820 | 12,964 | 变（其余 21 个为 0） |
| `target_page_genes` | 2,163 | 17,478 | 0.25% | 6,475 | 4,834 | **真恒定** |
| `representative_assets` | 48 | 6,892 | 0.10% | 1,503 | 1,377 | 变 |
| `diseases` | 22 | 6,107 | 0.09% | 1,669 | 1,462 | **真恒定** |
| `disease` | 22 键 | 5,871 | 0.08% | 2,336 | 1,979 | 变 |
| `scoring_policy` | 14 键 | 2,005 | 0.03% | 945 | 780 | 变 |
| `genetic_assessments` / `scored_metric_count` | 0 条 / int | 4 | 0.00% | — | — | `genetic_assessments` 恒空；`scored_metric_count` 随疾病 |

压缩实测（同一份 6.99 MB）：**gzip 1,319,289 B（18.9%）/ brotli q11 214,094 B（3.1%）**。brotli 的 4 MB 窗口能跨 42 KB 的行做长距匹配，gzip 的 32 KB 窗口做不到——**这一个事实决定了后面所有结论的方向**。

### 2.3 `rows` 内部（6,141,183 B）

| row 键 | 字节 | 占 rows | 每行均值 | 说明 |
|---|---:|---:|---:|---|
| `profile` | 4,382,793 | **71.37%** | 29,815 | 389 个 `snake_case` 列，DB 原样投影 |
| `metric_values` | 1,673,810 | **27.26%** | 11,386 | 329 个 `metric_name → 值` |
| `metric_states` | 39,943 | 0.65% | 272 | 2 个状态键 |
| `target` | 36,257 | 0.59% | 247 | 6 个靶点身份字段 |

`profile` 里最大的单项是 **`metric_annotations`**：1,910,423 B（占 `profile` 43.6%、占整个 payload 27.3%），内容是"每个度量列一个 {availability, missing_data_explanation, …}"。全表（147 行 × 293 个列键）去重后 **只有 87 个不同字符串**（availability 4 / missing_data_explanation 37 / missing_data_note 43 / value_note 3）。

### 2.4 `metrics` 内部（660,853 B，344 条，均值 1,921 B/条）

| 键 | 字节 | 占比 |
|---|---:|---:|
| `description` | 162,772 | 24.6% |
| `missing_data_explanation` | 79,564 | 12.0% |
| `source_provenance` | 73,482 | 11.1% |
| `hover_summary` | 39,055 | 5.9% |
| `source_release` | 23,481 | 3.6% |
| `disease_id` | 17,888 | 2.7% |
| 其余 24 个键 | ~264,611 | 40.1% |

纯散文（description 162,772 + missing_data_explanation 79,564 + source_provenance 73,482 + hover_summary 39,055 + scoring_rationale 11,279 = **366,152 B，占 55.3%**），但 UI 的 tooltip 真的在用（`description` 在 bundle 中被引用），**不可裁**。

### 2.5 `target_page_genes`：只有索引，没有详情

2,163 条、全部是裸基因符号，均值 **8.08 B/条**，合计 17,478 B。bundle 里只做一件事：

```js
x.target_page_genes.includes(H) ? <Link to={`/targets/${H}.html?ind=${w}`}> : <span>
```

即"这个基因有没有详情页"的白名单。**详情页是另一条 SQL、另一份 payload**：实测 PSEN1 2,234,812 B（brotli 156,993）、APP 1,582,568 B（brotli 129,024），18 个顶层键，最大项是 `publications`（672–915 KB）。所以「2,163 个详情页」的成本是 **2,163 × ~1.9 MB ≈ 4.1 GB raw / ~300 MB brotli**，相当于 22 个疾病态全量镜像的 21 倍（raw）/ 57 倍（brotli）（见 §7 风险 1）。

### 2.6 首屏那份 12,016,643 B 的文件装了什么

`public/bioagent-apps/atlas/app-query-data.json` 是**三条完整录制**（`[{sql, data}, …]`），不是单条响应：

| 记录 | SQL 字节 | response 字节 | 占文件 | 内容 |
|---|---:|---:|---:|---|
| 0 | 13,285 | 7,735,661 | 64.6% | AD dashboard（首屏唯一需要的那条） |
| 1 | 14,610 | 2,485,773 | 20.8% | 靶点详情 PSEN1 |
| 2 | 14,606 | 1,752,656 | 14.6% | 靶点详情 APP |
| 合计 | **42,501（0.35%）** | **11,974,090（99.65%）** | | 外层结构 52 B |

两个要点：

1. **SQL 只占 0.35%**，体积账与 SQL 无关；真正浪费的是 **35.4% 的字节是两条还没被点开的详情页**。它们和 dashboard 在同一个文件里，所以首屏必须一并下载、一并解析。
2. **response 是"字符串里的 JSON"**：文件里存的是长度 7,307,260 的字符串（未 minify、保留 `, ` / `: `），落盘时再转义一层，于是 7.31 MB → 7.74 MB。同一份内容若按 minify 存只要 6.99 MB（−5.7%）。

**首屏 CPU 是双层 parse**（实测，脚本 `ds_parse_live.mjs`，两次：61.3 / 68.7 ms）：外层 `response.json()` 解析 12 MB ≈ **22–24 ms**，bundle 拿到字符串后再 `JSON.parse` 7.3 MB ≈ **39–45 ms**，合计 **约 65 ms**（桌面 i7；中端手机按 4× 估约 **260 ms**），而其中只有 64.6% 的数据是首屏要用的。
触发时机也是无条件的：`app-bridge.ts:208` 收到第一条 `operation === "app.query"` 就 `loadAppSnapshot(appId)` → 整个 12 MB 下载 + parse，与疾病无关、与是否点过详情页无关，且 `snapshotCache` 只按 `appId` 缓存一次。

---

## ③ 重复度与理论最小体积

### 3.1 哪些块真的恒定（用 SQL 判定，不靠观感）

上游 SQL 内嵌在 bundle 里（13,126 字符），逐个子查询看 `FROM`：

| 块 | 定义 | 结论 |
|---|---|---|
| `target_page_genes` | `SELECT json_agg(t.gene_symbol …) FROM targets t WHERE t.published_target` | **全局恒定**（无疾病过滤，已排序） |
| `diseases` | `SELECT json_agg(…) FROM diseases x ORDER BY display_order, code` | **全局恒定** |
| `metrics` | `FROM dashboard_metrics m JOIN selected d ON d.id=m.disease_id`，且 `served_metrics` 要减去该疾病"所有行都为空"的列（`empty_columns`/`omitted`） | **不恒定**：344 条里每条都带 `disease_id`（实测全部 = AD 的 UUID，17,888 B），且条目数随疾病剔除而变 |
| `disease` / `scoring_policy` | `FROM selected d` | 按疾病 |

**必须推翻的前提**：「metrics 恒定」只在"条目数"上成立于 AD 与 FTD（都是 344），字节层面不成立（每条含本疾病 `disease_id`），逻辑层面也不保证（`omitted` 依赖该疾病 cohort 的空列判定）。影响：共享常量块前必须逐疾病比对 `metrics` 的条数与内容 hash，不一致就退回逐疾病存储。

真恒定的只有 `diseases`(6,107) + `target_page_genes`(17,478) = **23,585 B，占 AD payload 0.34%**。把 `metrics` 的 `disease_id` 提出后算"近恒定"，合计 **684,438 B = 9.4%**。

### 3.2 理论最小体积（实测压缩，不是估算）

| 方案 | raw | gzip | brotli |
|---|---:|---:|---:|
| 22 份各自独立（现状口径） | 191,090,445 | 33,825,115 (32.26 MiB) | 5,292,033 (5.05 MiB) |
| 22 份各自独立（T2 瘦身后） | 94,891,434 | 7,392,234 (7.05 MiB) | 4,091,505 (3.90 MiB) |
| **理论最小**：恒定块只存 1 份（现状口径） | 176,717,247 | 32,389,366 (30.89 MiB) | 4,288,632 (4.09 MiB) |
| **理论最小**：恒定块 1 份 + T2 瘦身 | 80,518,236 | 5,956,485 (5.68 MiB) | 3,088,104 (2.95 MiB) |

恒定块一份 = 684,438 raw / 68,369 gzip / **47,781 brotli**；22 份重复的代价 = 21 × 上述 = 14.37 MB raw / **1.44 MB gzip / 1.00 MB brotli**。

**结论：去重恒定块只能省 7.5%（raw）/ 4.4%（gzip）/ 19.1%（brotli）。** 因为 `rows` 占 90.4%（按回归外推 172.7 MB / 191.1 MB），去重去不掉主体。想显著降体积只能动 `rows` 内部——这就是 T1/T2 的价值。

### 3.3 无损瘦身阶梯（每一级都可被 bridge 原样回填，**不改上游 bundle**）

| 级 | 变换 | raw | gzip | brotli | 相对 V0 |
|---|---|---:|---:|---:|---|
| V0 | 原样 | 6,992,931 | 1,319,289 | 214,094 | — |
| T1 | 删 `rows.metric_values`（由 `metrics[].profile_column` + `profile` 重建，48,363 格实测 **0 mismatch**） | 5,316,622 | 514,625 | 177,572 | −24.0% / −61.0% / −17.1% |
| T2 | T1 + `metric_annotations` 字典化（87 个字符串提到顶层词表，16,666 B） | **3,891,417** | **310,450** | **172,111** | **−44.4% / −76.5% / −19.6%** |
| T3 | T2 再把 `metrics` 散文（description/source_provenance/scoring_rationale，248,222 B）拆成第二请求 | 3,643,195+248,222 | — | — | 不推荐（tooltip 立即要用） |

`JSON.parse` 实测（本机 i7，Node 22）：V0 33.4 ms → T2 19.6 ms。按中端手机 4× 估：130 ms → 78 ms；堆内存同比例下降（7 MB → 3.9 MB 字符串 + 对象图）。

> gzip 的 −76.5% 远大于 brotli 的 −19.6%，原因是 `metric_values` 把同一批数字换了 329 个键名再写一遍，超出 gzip 32 KB 窗口的匹配距离；brotli 4 MB 窗口本来就能把这份重复压掉。**这决定了：部署端只用 gzip 时，瘦身是刚需；有 brotli 时，瘦身主要是省内存和解析。**

---

## ④ 四种策略对照

共同前提：上游是"一个疾病态一次取数、内部任意钻取"（`target_detail` 与 `2×2 View` 都是客户端路由，0 新请求）。我方现状：`app-bridge.ts:208` 收到第一条 `app.query` 就把 **整个** `app-query-data.json`（12,016,643 B = 42,501 B SQL + 11,974,090 B 三条 response，其中 35.4% 是两条详情页）下载并 `response.json()` 解析，按 SQL 精确匹配后把 `data` 原样回给 iframe；**仓库内没有** `/v2/apps/{slug}/app-query` 这类通道（`grep -r "app-query"` 只命中 `app-bridge.ts` 与一处注释）。

### 4.1 bundle 改不了，但不需要改

`public/bioagent-apps/atlas/index-ClxJF_0i.js`（845,937 B）是上游打包 + 混淆产物，改它的加载逻辑不现实。**但拦截点本来就不在它里面**：应答逻辑全在我方 TS：

```
app-bridge.ts:208   if (message.operation === "app.query") {
app-bridge.ts:209     void loadAppSnapshot(appId).then((rows) => { …
app-bridge.ts:210       const answer = answerAppQuery(rows, sql);
app-bridge.ts:214       reply(event.source, { type: "phylo-app-response", requestId, … answer })
```

bundle 侧的校验（`ry()`，反混淆后可见）非常死板，反过来说也给了明确的回包契约：

```js
if (!Array.isArray(s.columns) || !s.columns.every(o => typeof o == "string")) throw
if (!Array.isArray(s.rows) || s.row_count !== s.rows.length || typeof s.truncated != "boolean") throw
if (s.rows.length !== 1 || s.columns.length !== 1) throw
if (typeof s.rows[0][s.columns[0]] != "string") throw
return JSON.parse(s.rows[0][s.columns[0]])      // ← 双层 parse 的根源
```

所以回包必须恰好是 `{columns:["json_build_object"], rows:[{"json_build_object":"<payload 字符串>"}], row_count:1, truncated:false}`。**这也是 S3 唯一要付的额外代价：瘦身数据必须先 `JSON.stringify` 再塞进字符串**（实测 T2 对象 stringify ~21 ms vs 原样 ~38 ms，桌面）。好处是它不校验 payload 内部结构，`rehydrate()` 出来的对象只要形状对就能过。

**结论：S1/S2/S3 全部可以在父页面完成，bundle 一行不改**；唯一约束是"回给它的 `data` 必须与上游同形"。S3 的 `rehydrate()` 就插在 `answerAppQuery` 里。

| | S1 全量内置 | S2 单疾病懒加载 | S3 瘦身内置 | S4 服务端聚合/按需 |
|---|---|---|---|---|
| 首屏字节（AD） | 5.05 MB brotli / 32.3 MB gzip（22 份一个包） | 214 KB brotli / 1.29 MB gzip（现状 478 KB → −55%，只因拆文件） | **172 KB brotli / 310 KB gzip** | 取决于缓存命中；未命中=上游 4.2–15.5 MB |
| 首屏耗时（4G 5 Mbps，625 KB/s） | 8.1 s（brotli）/ 52 s（gzip） | 0.34 s（br）/ 2.06 s（gz）+ 解析 0.13 s | **0.28 s（br）/ 0.50 s（gz）+ 解析 0.08 s** | 未命中 = 上游 `ms` 2.1–13.9 s **+** 传输，必超 2 s |
| 仓库/镜像体积 | 191 MB（T2 后 95 MB） | 191 MB / 95 MB（按需下发） | 95 MB | 数据留在服务端，仓库 ~0，但要新存一份 |
| 离线可用 | 22 个全可 | 只已访问过的 | 只已访问过的 | 全不可 |
| 实现改动 | 生成 1 个 191 MB JSON + `app-bridge.ts` 改一次性读入（~10 行） | 拆分现有 12 MB 文件（dashboard / 详情分离）+ `loadAppSnapshot` 改按 SQL 取 `d/<slug>.json` + 常量块合并（`app-bridge.ts` ~40 行） | S2 之上加 build 脚本 + `rehydrate()`（~60 行）+ 每疾病断言 | **新建接口**：`GET /api/atlas/[appId]/disease?ind=<slug>`（或复用 `loadAtlas` + 上游结构适配层）→ 新路由 + 快照存储 + SQL→slug 解析 + 鉴权 + 缓存头（~200 行，且 `loadAtlas` 产出的 `AtlasPayload` 与上游结构不同，适配层要另写） |
| 失效模式 | 单文件损坏全站挂；190 MB 解析在移动端 OOM；首屏必超预算 | 首次切换疾病 0.2–0.4 s 空窗；SQL 未命中 → bundle 原生 "query snapshot not captured" | 回填与上游语义漂移 → 单元格缺值（靠断言拦）；brotli 不可用则首屏翻倍 | 上游慢/限流直接暴露给用户；现有 `Cache-Control: private, no-store` 会丢掉 CDN 缓存 |
| 结论 | ✗ 首屏不可能进 2 s | ✓ 基础 | ✓ 必须叠加 | ✗ 首屏；仅可做后台预热 / 详情页按需 |

> 表中"首屏字节"只算**数据**；iframe 的 `index-ClxJF_0i.js` 另有 200 KB brotli（首次冷启动必付，之后走 hash 长缓存），字体另计，详见 §5.4。

> 补充：S4 的"复用既有通道"不成立。`src/app/api/atlas/[appId]/route.ts` 只有 `GET`（39 行），`src/lib/atlas/serve.ts` 的 `loadAtlas()` 返回自研结构 `AtlasPayload`（`dataset/authorization/methodology/dimensions/targets/evidence/provenance`），**不含** `metrics/diseases/target_page_genes/rows/annotations`；且该路由写死 `Cache-Control: private, no-store`，改造成数据通道会同时丢掉 CDN 缓存。S4 若要做，等于新建接口 + 新存一份 95–191 MB 数据 + 写一层上游结构适配 —— 但它仍然解决不了首屏：上游库查询本身 2.1–13.9 s。

---

## ⑤ 推荐方案：S2 + S3(T2)

### 5.1 落盘布局

```
public/bioagent-apps/atlas/
  app-query-data.json          # 可选：整体回退用（上线初期保留，稳定后下线）
  d/_const.json                # 常量块：metrics + diseases + target_page_genes + scoring_policy（~48 KB br）
  d/ad.json … d/vad.json       # 22 个 T2 瘦身疾病块（118–290 KB br / 200–542 KB gz）
  d/_index.json                # slug → 文件 + 归一化 SQL 指纹 + rows/bytes/sha256
  p/PSEN1.json  p/APP.json …   # 详情页快照，按基因懒加载（点开才取；现只有 2 个）
```

> `app-query-data.json` 里的 2 条详情页必须先搬出去——它们是首屏 35.4% 的字节，而首屏根本用不到。

### 5.2 瘦身做什么（用真实 key 名）

**T1 砍：`rows[].metric_values`（329 个键 / 1.67 MB）**
回填规则与上游 SQL 完全一致：

```js
for (const m of metrics) {
  const v = profile[m.profile_column];
  metric_values[m.metric_name] =
    (typeof v === "number" || typeof v === "string" || typeof v === "boolean") ? v : null;
}
```
AD 全量校验：48,363 格、0 mismatch。构建时对每个疾病跑同一断言，失败即中断构建。

**T2 砍：`profile.metric_annotations` 的字符串（1.49 MB → 16.6 KB 词表 + 整数下标）**
回填：`{availability, missing_data_explanation, missing_data_note, value_note}` 按 4 个数组下标还原，`-1` 表示缺键。缺键与 null 语义不同（bundle 用 `'x' in ann` 判断），必须保留"缺失"与"值为空"的区别。

**明确不砍（试过，被证伪）**

| 候选 | 字节 | 为什么不能砍 |
|---|---:|---|
| `profile` 里 198 个"bundle 从未出现"的列 | 990,808（22.6% of profile） | 其中 80 个以字面量出现在 bundle，另 118 个通过 `metrics[].profile_column` 动态读取（如 `gastric_max_absolute_delta_expression_percent_scrnaseq_proxy`）。"不在字面量里"≠"不读"。**可裁列数 = 0** |
| `target_page_genes` | 17,478 | 详情页链接白名单；砍了链接降级成纯文本（不 404，但丢入口） |
| `metrics.description` 等散文（`description`+`source_provenance`+`scoring_rationale`） | 248,222（实测 T3 拆分） | tooltip 直接用；只能拆第二请求（T3），不值 |
| `annotations` | 152,370 | 机制标注，AD 独有（441 条），其它疾病为 0，本身不浪费 |

### 5.3 三档典型疾病的体积（T2 后：raw / gzip / brotli）

| 疾病 | rows | wire（现状） | T2 raw | T2 gzip | T2 brotli | 传输（625 KB/s） |
|---|---:|---:|---:|---:|---:|---:|
| **AD**（实测） | 147 | 7,735,661 | 3,891,417 | 310,450 | 172,111 | 0.28 s |
| **vad**（最小，估） | 79 | 4,187,758 | 2,368,253 | 204,908 | 121,113 | 0.19 s |
| **nsclc**（最大，估） | 324 | 15,508,734 | 7,378,099 | 555,488 | 296,633 | 0.47 s |
| 22 疾病合计 | 3,833 | 191,090,445 | 94,891,434 | 7,392,234 | 4,091,505 | — |

（模型校验：AD 的 gzip 估计 306,974 vs 实测 310,450，−1.1%；brotli 估计 176,019 vs 172,111，+2.3%；raw −0.0%。21 个疾病的原始字节是 census 实测，压缩字节由 AD 曲线插值，误差带 ±3.3%。）

### 5.4 首屏 2 s 预算

首屏的字节不止数据。实测（`public/bioagent-apps/atlas/`）：

| 资源 | raw | gzip | brotli | 是否可缓存 |
|---|---:|---:|---:|---|
| `index.html` | 9,618 | 3,810 | 3,218 | 否 |
| `style-DMVSIxvf.css` | 1,173 | 460 | 358 | 是（hash 文件名） |
| `index-ClxJF_0i.js` | 845,937 | 242,275 | **200,388** | 是（hash 文件名） |
| `d/_const.json`（新增） | 684,438 | 68,369 | **47,781** | 是 |
| `d/ad.json`（新增，T2） | 3,891,417 | 310,450 | **172,111** | 是 |
| fonts/*.woff2（Inter 英文子集，5 个字重 300/400/500/600/700） | 168,364 | — | — | 是 |
| fonts/*.otf（DieGrotesk 1 + Signifier 2） | 1,606,280 | — | — | 是，**不阻塞文字渲染（见下）** |

> 字体统计口径（逐个文件实测，`ls -l public/bioagent-apps/atlas/fonts/`）：共 **9 个文件 / 2,356,232 B**（2.25 MiB）。`woff2` 5 个 168,364 B；`otf` 3 个 1,606,280 B（DieGrotesk-Regular 290,232 / Signifier-Regular 624,896 / Signifier-RegularItalic 691,152）；另有 `inter-tight-variable.ttf` 581,588 B。
> **渲染阻塞问题已解除**：bundle 内 19 处 `@font-face` 全部声明 `font-display: swap;`（`grep -o "font-display:.\{0,14\}" index-ClxJF_0i.js` → `19 font-display: swap; }`），因此字体不会阻塞首屏文字绘制，只占带宽；`otf` 是否被首屏真正请求仍未实测。

**关键：bundle JS 200 KB brotli 与 AD 数据 172 KB 同一量级。** 只算数据会低估首屏。

现状对照：首屏拉的是 12,016,643 B（brotli **478,361** / gzip 1,850,305），其中 35.4% 是两条没点开的详情页；CPU 是**双层 parse**——外层 ~22 ms + 内层 ~40–45 ms ≈ **65 ms**（桌面），中端手机约 **260 ms**。推荐方案把它降到 48+172 KB brotli，CPU 变成"我方 stringify ~21 ms + 帧内 parse ~20 ms ≈ 41 ms"（桌面，−37%），中端手机约 165 ms。**只做"把详情页从 dashboard 文件里拆出去"这一步，首屏就从 478 KB 降到 214 KB brotli，不需要任何数据裁剪。**

| 场景 | 首屏字节（brotli） | 625 KB/s | 250 KB/s | 125 KB/s |
|---|---:|---:|---:|---:|
| 冷启动（bundle 未缓存） | 3.2+0.4+200+48+172 = **423 KB** | 0.68 s → **1.0–1.2 s（含 boot）** | 1.69 s → **~2.0 s 临界** | 3.38 s ✗ |
| 热启动（bundle 已缓存） | 48+172 = **220 KB** | 0.35 s → **0.6 s** | 0.88 s → **1.1 s** | 1.76 s → 1.9 s 临界 |
| 只给 gzip，热启动 | 68+310 = **378 KB** | 0.60 s | 1.51 s | 3.0 s ✗ |
| S1 全量内置，热启动 | 48+4,092 = **4.14 MB** | 6.6 s ✗ | 16.5 s ✗ | ✗ |

**结论：能进 2 s，但只在 ≥5 Mbps 时稳；2 Mbps 冷启动约 2.0 s（临界）；1 Mbps 无论怎么瘦身都进不去（bundle 本身就 200 KB）。**
两个必须落实的前提：① 真的下发 brotli（`public/` 静态文件不会自动预压缩，需预生成 `.br` 或走会 brotli 的 CDN）；② 把 iframe 的 `index.html` + JS + 数据一起做长缓存，否则每次冷启动都付那 200 KB。剩余 0.6–1.0 s 留给 iframe boot 与首屏绘制。
（`.otf` 字体合计 1,606,280 B；bundle 内 19 处 `@font-face` 均为 `font-display: swap`，不阻塞文字渲染，但仍占带宽。若首屏确实请求它们，冷启动会多付 1.5 s 以上带宽时间——建议优先排查是否真被请求，未被请求就删掉。）

### 5.5 补齐与切换的行为

1. 打开应用 → 并行取 `d/_const.json`（48 KB br）+ `d/ad.json`（172 KB br）→ `rehydrate` → 应答 AD 的 dashboard SQL。
2. 用户切疾病 → 用归一化 SQL 提取 slug（`lower('ad')` 出现在 SQL 里，现有 `normalizeAppSql` 已小写化，可直接匹配）→ 命中内存 Map 则同步返回；未命中则 `fetch d/<slug>.json`（0.19–0.47 s）→ 回填 → 返回。**加载期间 iframe 显示 bundle 自己的 loading，不新增 UI。**
3. 首屏稳定后 `requestIdleCallback` 预取 P1 档 3 个（nsclc/dcm/uc ≈ 723 KB br）。
4. 详情页 `/targets/{GENE}.html` 仍按基因懒加载（见风险 1），与疾病策略解耦。

---

## ⑥ 21 个疾病的补齐优先级

排序依据：`rows`（该疾病被打分的靶点数 = 证据量，实测），同档按上游 `ms` 升序（先拿快的，早点暴露失败）。AD 已有 → P0。**注意这是"数据量"排序，不是"用户热度"**——本仓库没有使用遥测，无法用真实访问量排序。

| 优先级 | slug | rows | wire | T2 brotli | ms | 备注 |
|---|---|---:|---:|---:|---:|---|
| P0 | ad | 147 | 7.7 MB | 172 KB | — | 已内置 |
| **P1** | nsclc | 324 | 15.5 MB | 290 KB | 6001 | 最大单条 |
| | dcm | 230 | 10.9 MB | 220 KB | 5965 | |
| | uc | 220 | 10.6 MB | 213 KB | 4903 | |
| | ra | 216 | 10.3 MB | 210 KB | 4658 | |
| | ckd | 215 | 11.1 MB | 209 KB | 3551 | |
| **P2** | sle | 210 | 10.2 MB | 206 KB | 6432 | |
| | cd | 209 | 10.2 MB | 205 KB | 4945 | |
| | hf | 207 | 10.4 MB | 203 KB | 6874 | 高患病率，可提前 |
| | copd | 207 | 9.8 MB | 203 KB | 8320 | 高患病率，可提前 |
| | ihd | 205 | 10.0 MB | 202 KB | 4930 | 高患病率，可提前 |
| | ipf | 204 | 10.1 MB | 201 KB | 5959 | |
| **P3** | als | 195 | 9.3 MB | 195 KB | 3779 | |
| | rcc | 166 | 8.5 MB | 173 KB | 5745 | |
| | sjo | 140 | 6.8 MB | 155 KB | 3971 | |
| | pdac | 131 | 7.1 MB | 149 KB | 4407 | |
| | gastric | 130 | 7.0 MB | 148 KB | **13919** | 唯一 >10 s，建议单独重试预算 |
| **P4** | crc | 116 | 6.3 MB | 140 KB | 6006 | |
| | ms | 105 | 5.5 MB | 135 KB | 3405 | 高患病率，可提前 |
| | psp | 93 | 4.9 MB | 127 KB | 2138 | |
| | ftd | 84 | 4.5 MB | 121 KB | — | |
| | vad | 79 | 4.2 MB | 118 KB | 2191 | 最小，适合做冒烟用例 |

若产品口径是"常见病优先"，把 **hf / copd / ihd / ckd / ms** 整体前移到 P1、把 nsclc/dcm 降到 P2，其余不变。

---

## ⑦ 风险与未验证项

1. **`/targets/{GENE}.html` 会 404 吗？不会直接 404，但绝大多数会落到"未采集"态。** 删 `target_page_genes` 不会造成 404——bundle 只是把基因名从 `<Link>` 降级为 `<span>`；真正的问题是详情页需要**按基因的 profile 快照**，我们只有 PSEN1、APP 两条。2,161 个基因会命中 bundle 的 `query snapshot not captured` 错误态。补齐成本 2,163 × ~1.9 MB ≈ **4.1 GB raw / ~300 MB brotli**，相当于 22 个疾病态的 21 倍（raw）/ 57 倍（brotli），必须服务端按需或直接代理，不能打进前端包。
2. **`metrics` 逐疾病不同**（`disease_id` + `omitted` 剔除）。共享常量块前必须逐疾病比对条数与 hash；不一致的疾病退回独立存储。AD/FTD 都是 344 只是观测巧合，不能当成保证。
3. **T1 回填的语义风险**：`metric_values` 的 `'null'::jsonb`（真 null）与"列不存在"不同。回填时用 `typeof v ∈ {number,string,boolean}` 判定，布尔 `false` 必须保留（`false` 是数据）。AD 已验证；每个新疾病必须重跑断言。
4. **T2 的"缺失 vs 空"**：`metric_annotations` 里 `-1` 表示整键缺失，不能压成 `null`。
5. **列级裁剪已被自身证伪**：一度以为 198 个 `profile` 列是死列（bundle 字面量 0 命中，990,808 B），但其中 118 个经 `metrics[].profile_column` 动态读取。**任何"bundle 没写过这个字符串"的推断都必须叠加"不在 metrics.profile_column 里"才成立，交集为 0。**
6. **gzip/brotli 差异是部署问题，不是代码问题**：T2 后 gzip 310 KB vs brotli 172 KB，在 ≤1 Mbps 时前者超预算。上线前必须确认 CDN 真的接受 `br`。
7. **现有 `Cache-Control`**：`src/app/api/atlas/[appId]/route.ts` 用 `private, no-store`。静态文件走 CDN 才能吃长缓存；一旦为了 S4 改成 API 下发，会丢掉这层缓存。
8. **未验证项**：① 21 个疾病的真实压缩字节（模型带 ±3.3%，census 回归残差最大 ±5.4%）；② 移动端真实解析/堆内存（只有桌面 Node 数据）；③ iframe boot 到首屏绘制的耗时（无实测，§5.4 只算传输+解析）；④ 上游改版后 bundle 是否引入对现有"未使用列"的引用（每次升级需重跑 `ds_deadcols.py`）。

---

## ⑧ 证据与复跑

### 输入
- `evidence/atlas-disease-census-20261118.json`（22 条：bytes/rows/ann/assets/pages/ms）
- `E:/tmp/atlas-app-query-data.json`（AD dashboard + PSEN1/APP 两条详情，12,016,643 B）
- `public/bioagent-apps/atlas/index-ClxJF_0i.js`（845 KB，内含 13,126 字符 SQL 与全部字段读取点）
- `public/bioagent-apps/atlas/app-query-data.json`（现状快照，12,016,643 B）

### 复跑命令（全部在 `E:/biomni-dive-20261118` 下）

```bash
python scripts/ds_extract_ad.py     # 从录制中抽出 AD payload → data/_ad-payload.json
python scripts/ds_dissect.py        # 顶层字段/rows 内部/样本 + 落盘切片
python scripts/ds_keys.py           # metrics/profile/metric_values 逐键开销 + 回填校验（48,363 格 0 mismatch）
python scripts/ds_annot.py          # metric_annotations 结构、87 个去重取值、切片
python scripts/ds_deadcols.py       # bundle 字符串扫描（结论：可裁列 = 0）
node   scripts/ds_compress.mjs      # 各字段/切片 gzip -9 + brotli q11 实测
python scripts/ds_trim.py           # 早期的 V1..V4（含已证伪的列裁剪，保留作反例）
python scripts/ds_trim2.py          # 修正后的 T1/T2/T3 无损阶梯
node   scripts/ds_compress2.mjs     # V0..V4 压缩 + JSON.parse 计时
node   scripts/ds_compress3.mjs     # T1/T2/T3 压缩 + 解析计时
node   scripts/ds_curve.mjs         # 压缩率随行数变化（现状口径）
node   scripts/ds_curve_t2.mjs      # 压缩率随行数变化（T2 口径）
python scripts/ds_model.py          # 22 疾病 (rows, bytes) 回归：R²=0.9912，中位残差 2.67%
node   scripts/ds_parse_live.mjs     # 首屏双层 parse 实测（12 MB 外层 23.7 ms + 7.3 MB 内层 45.0 ms）
python scripts/ds_final2.py         # 终版逐疾病模型 → data/disease-strategy-20261118.json
```

### 关键实测数字一览

| 指标 | 数值 |
|---|---|
| AD payload（minify / 转义后 body） | 6,992,931 / 7,735,661 B |
| AD gzip / brotli（现状） | 1,319,289（18.9%）/ 214,094（3.1%） |
| AD gzip / brotli（T2） | 310,450 / 172,111 B |
| 现状快照文件（12,016,643 B）gzip / brotli | 1,850,305 / 478,361 B |
| 其中 SQL / response | 42,501 B（0.35%）/ 11,974,090 B（99.65%） |
| 其中 AD dashboard / PSEN1 / APP | 7,735,661（64.6%）/ 2,485,773（20.8%）/ 1,752,656（14.6%） |
| 首屏双层 parse（桌面 / 手机估） | ~22 + ~40–45 = 61–69 ms / ~260 ms |
| 22 疾病 wire / rows | 191,090,445 B / 3,833 行 |
| 22 疾病 gzip / brotli（各自独立） | 33,825,115 / 5,292,033 B |
| 22 疾病 gzip / brotli（T2） | 7,392,234 / 4,091,505 B |
| 理论最小 gzip / brotli（T2 + 恒定块一份） | 5,956,485 / 3,088,104 B |
| 恒定块一份 | 684,438 raw / 68,369 gzip / 47,781 brotli |
| JSON.parse 单层（桌面） | V0 33.4 ms → T2 19.6 ms |
| 详情页单条 | 1,582,568–2,234,812 raw / 129,024–156,993 brotli |
