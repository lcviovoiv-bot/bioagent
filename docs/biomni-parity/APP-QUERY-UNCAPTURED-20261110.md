# app.query 未录制查询清单（2026-11-10）

任务：计划 §4 B7 第 2 步（`docs/biomni-1to1-next-phase-20261109.md`）、手册 WP6 第 1 步（`docs/biomni-1to1-agent-handoff-20261109.md`）。
范围：`public/bioagent-apps/atlas/`、`public/bioagent-apps/mjff/` 的 bundle 与录制快照；只读分析，未修改任何 bundle、快照或参照 PNG。

## 1. 结论

| 项 | Atlas | MJFF | 合计 |
|---|---|---|---|
| bundle（`index-*.js`） | `index-ClxJF_0i.js` | `index-C9LEtb-p.js` | 2 |
| bundle 中的 `app.query` SQL 模板 | 2（dashboard 1 个参数、profile 2 个参数） | 2（dashboard 无参数、profile 1 个参数） | 4 |
| `app-query-data.json` 录制快照 | 3 条（dashboard `ad`、profile `PSEN1`、profile `APP`） | 2 条（dashboard、profile `TMEM175`） | 5 |
| 候选查询状态（参数取值） | 22 个疾病 + 2163 个靶点页 | 1 个 dashboard + 227 个靶点页 | 2413 |
| **未录制候选状态** | **21 + 2161 = 2182** | **0 + 226 = 226** | **2408** |

- 4 条 SQL 模板都至少被录制过一次，**不存在整条模板从未录制的查询**；未录制的是模板参数的具体取值（不同疾病、不同靶点）。
- 这 2408 个状态现在由数据桥返回 `query snapshot not captured`（`ok: false`，不带 `data`），bundle 显示自带的 “The data could not be loaded.” 错误态；不编造数据。精确匹配改动见同分支提交与 §5。

## 2. 方法（静态分析，可复现）

1. **取 bundle 里的 SQL 模板。** 用反引号字符串正则从 `public/bioagent-apps/<app>/index-*.js` 提取模板字面量，按 JS 语义把 CRLF 归一为 LF、解码 `\\` 等转义（bundle 发送的是 cooked 值）；再按 SQL 形状分类：Atlas dashboard = 以 `WITH selected AS (` 开头、含 `FROM diseases d`、1 个 `:'slug'`；Atlas profile = 以 `-- A target profile …` 开头、2 个 `:'slug'`；MJFF dashboard = `SELECT jsonb_build_object(…'targets'…) FROM targets t;`、无参数；MJFF profile = `WITH selected AS (… JOIN target_profiles …)`、1 个 `:'slug'`。
2. **确认调用路径。** 两个 bundle 各自只有一个 `app.query` 调用封装（Atlas `Qb`/`ry`，MJFF `qg`/`Fg`），SQL 都来自上述模板常量，没有其他 SQL 字面量；因此模板集合对当前 bundle 是完备的。
3. **确认参数替换。** 发送前 bundle 把 `:'slug'` 换成经单引号转义（`'`→`''`）的字符串：Atlas `sy()` 用 `replaceAll`（profile 的两处都替换），MJFF `x1()` 用 `replace`（只替换第一处）。录制快照里的 `sql` 是服务端收到的、参数已代入的文本。
4. **候选参数集来自录制快照本身：**
   - Atlas dashboard：录制 dashboard 文档的 `diseases[].dashboard_profile_parameter`（22 个疾病，SQL 里按小写匹配）；
   - Atlas profile：录制 dashboard 文档的 `target_page_genes`（2163 个有靶点页的基因）；
   - MJFF dashboard：无参数，只有 1 个状态；
   - MJFF profile：录制 dashboard 文档的 `targets[].gene_symbol`（229 个靶点中 227 个有 `gene_symbol`；rank 208 `Cardiolipin`、rank 226 `Lysophosphatidylinositol` 没有，见 §6）。
5. **逐个重建并比对。** 对每个候选值重建 bundle 会发出的 SQL，与录制快照的 `sql` 做规范化（折叠空白 + 统一小写）后的**精确**比较；能对上的取值即“已录制”，对不上的即“未录制”。重建必须能精确命中全部 5 条录制快照，否则脚本以退出码 1 结束（§4）。

复现命令（只读，不写 `public/bioagent-apps/**`）：

```bash
node scripts/apps-query-coverage.mjs          # 人读报告；有录制快照对不上时 exit 1
node scripts/apps-query-coverage.mjs --json   # 机器可读
```

## 3. 未录制查询清单

### 3.1 Atlas dashboard（21/22 未录制）

录制：`ad`（Alzheimer's Disease）。以下 21 个疾病槽位会发出与录制 SQL 仅参数不同的 dashboard 查询，未录制：

| 疾病 code | dashboard 参数 | 疾病 |
|---|---|---|
| UC | `uc` | Ulcerative Colitis |
| CD | `cd` | Crohn's Disease |
| SLE | `sle` | Lupus (SLE) |
| RA | `ra` | Rheumatoid Arthritis |
| SJO | `sjo` | Sjögren's Syndrome |
| MS | `ms` | Multiple Sclerosis |
| HF | `hf` | Heart Failure |
| DCM | `dcm` | Dilated Cardiomyopathy |
| IHD | `ihd` | Ischemic Heart Disease |
| CKD | `ckd` | Chronic Kidney Disease |
| ALS | `als` | Amyotrophic Lateral Sclerosis |
| FTD | `ftd` | Frontotemporal Dementia |
| PSP | `psp` | Progressive Supranuclear Palsy |
| VAD | `vad` | Vascular Dementia |
| IPF | `ipf` | Idiopathic Pulmonary Fibrosis |
| COPD | `copd` | COPD |
| CRC | `crc` | Colorectal Cancer |
| RCC | `rcc` | Renal Cell Carcinoma |
| PDAC | `pdac` | Pancreatic Ductal Adenocarcinoma |
| Gastric | `gastric` | Gastric Cancer |
| NSCLC | `nsclc` | Non-Small Cell Lung Cancer |

### 3.2 Atlas profile（2161/2163 未录制）

录制：`PSEN1`、`APP`。候选集是录制 dashboard 文档的 `target_page_genes`（2163 个），其余 2161 个全部未录制。**不逐条列出**（清单约 2161 行，且应以数据为准）；用 §2 脚本输出完整报告。已确认在候选集中的示例（非穷举）：

`SNCA`、`MAPT`、`LRRK2`、`APOE`、`TREM2`、`PSEN2`、`BIN1`、`CLU`、`PICALM`、`A4GALT`（脚本默认打印前 10 个未录制项）。

### 3.3 MJFF dashboard（0/1 未录制）

唯一的 dashboard 查询（无参数）已录制，无未录制状态。

### 3.4 MJFF profile（226/227 未录制）

录制：`TMEM175`。候选集是录制 dashboard 文档的 `targets[].gene_symbol`（227 个），其余 226 个未录制。示例（非穷举）：

`OGA`、`NOD2`、`USP30`、`STING1`、`ATP13A2`、`MCOLN1`、`TLR2`、`GPNMB`、`GCG`、`MAPT`。

## 4. 录制状态仍可精确命中（本次改动的回归基线）

对每条录制快照，用对应 bundle 模板 + 录制参数重建 SQL，规范化后与录制 `sql` 精确相等；这也是 §2 脚本的退出条件。

| app | 快照 | 录制参数 | 模板（规范化 sha256 前 16 位） | 重建后精确相等 |
|---|---|---|---|---|
| atlas | `app-query-data.json[0]` | `ad` | dashboard `c8eda9283addb189` | 是（13126 字符） |
| atlas | `app-query-data.json[1]` | `PSEN1` | profile `ec61569bce82675d` | 是（14422 字符） |
| atlas | `app-query-data.json[2]` | `APP` | profile `ec61569bce82675d` | 是（14418 字符） |
| mjff | `app-query-data.json[0]` | 无参数 | dashboard `c92c59c5572c6c54` | 是（126 字符） |
| mjff | `app-query-data.json[1]` | `TMEM175` | profile `068b576f21d3461a` | 是（1857 字符） |

文件级证据（sha256，整文件字节）：

| 文件 | 字节 | sha256 |
|---|---|---|
| `public/bioagent-apps/atlas/index-ClxJF_0i.js` | 845,937 | `ac2e2e38c461258fd70c9459e5557c7da3fcf1dc82d1bbb69ef03389f179fd1b` |
| `public/bioagent-apps/mjff/index-C9LEtb-p.js` | 570,063 | `f81061d7f47b5c6a261738c0581473583aad4db878e4d633d03ac5a0d65629a7` |
| `public/bioagent-apps/atlas/app-query-data.json` | 12,016,643 | `722bc47f47a9aabbf52274088439dd871dca2f90384f8aaa234f60a766638cc1` |
| `public/bioagent-apps/mjff/app-query-data.json` | 719,194 | `cdb29a986235f227982119d3580e931a52f2a8cab278f7f9456617e79b97b3e6` |

## 5. 数据桥行为（与清单对应的代码）

- 代码位置：`src/components/workbench/biomni/atlas/app-bridge.ts`（计划里写的 `AtlasView.tsx` 中的 `sql.includes(...)` 已在提交 `a495f541`、`9cff006d` 抽出到该文件；`AtlasView.tsx` 只负责挂载 `attachAppBridge`）。
- 旧行为（本轮已移除）：dashboard 查询只按 `jsonb_build_object('targets'` 形状匹配，任何疾病都会拿到唯一录制的 `ad` 快照；profile 查询按符号包含匹配，存在把一条快照发给另一个状态的风险。
- 新行为：`normalizeAppSql()` 折叠空白、统一小写（引号里的疾病/基因值保持敏感），`matchAppSnapshot()` 只做规范化后的精确相等；未命中返回 `undefined`，`answerAppQuery()` 返回 `{ ok: false, error: "query snapshot not captured" }`，没有 `data`。bundle 收到 `ok: false` 后显示其自带错误态（Atlas: “The data could not be loaded. Try again.” / “This page could not be loaded”；MJFF: “The data could not be loaded.”）。
- 测试：`tests/atlas-app-bridge.test.ts`（不同查询不再拿到同一 payload、不同疾病/靶点不被跨喂、未录制查询保持 `query snapshot not captured` 且无数据；含一次真实 `postMessage` 桥接）。既有快照测试 `tests/atlas-app-pages.test.tsx` 仍通过。

## 6. 限制与未声称事项（Not claimed）

1. **未做浏览器实时抓包。** 当前环境没有运行中的应用/像素环境（no running app / pixel env），无法按 `APP-QUERY-CAPTURE-20261107.md` 的脚本在浏览器里录制全部 `app.query`；本文清单是 bundle 静态分析 + 录制快照比对的结果，**不是运行时观测**。运行时实际发出的查询集合可能受交互路径影响。
2. **只覆盖完整 SQL 模板字面量。** 若 bundle 重建后改为字符串拼接、条件拼 SQL，或新增 `app.query` 调用点，本清单会过期；需重跑 `node scripts/apps-query-coverage.mjs`（该脚本在录制快照对不上时会 exit 1）。
3. **候选集来自录制快照数据。** `diseases`、`target_page_genes`、`targets` 取自 2026-11-07 的录制 dashboard 文档；线上数据漂移（新增疾病/靶点页）会让候选数变化，本文不声称与线上实时一致。
4. **未验证未录制状态在上游产品中的确切 UI/像素。** 本仓库对未录制查询只保证「错误态 + 不编造数据」，沿用 bundle 自带错误态；上游产品对每种未录制状态的具体文案/布局没有证据。
5. **未补抓数据。** 补抓需要 Biomni 付费账号（手册 U1 / 计划 O3），本轮没有账号，未尝试。
6. **MJFF 两个无 `gene_symbol` 的靶点未纳入候选。** 排名 208 `Cardiolipin`、226 `Lysophosphatidylinositol` 没有基因符号，bundle 的 profile 路由 slug 来源未被确认，因此不计数、不声称其可查询。
7. **B7 其余步骤不在本文范围。** 第 1 步（11 条 iframe 状态的像素/像素环境对比报告）与第 5 步（Atlas/MJFF 数据与 bundle 使用授权，计划 O9，需用户书面确认）未做。

## 7. 参照

- 抓取方法：`docs/biomni-parity/APP-QUERY-CAPTURE-20261107.md`
- 录制数据说明：`docs/biomni-parity/APP-MJFF-DATA-20261107.md`（4 个请求：atlas dashboard、atlas APP profile、mjff dashboard、mjff TMEM175 profile；本轮快照里 atlas 另有 PSEN1 profile，共 5 条录制）
- 计划/手册：`docs/biomni-1to1-next-phase-20261109.md` §4 B7；`docs/biomni-1to1-agent-handoff-20261109.md` WP6、§1.2
