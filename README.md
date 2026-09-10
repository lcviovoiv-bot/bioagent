# 研域智能客服（试剂耗材 + 检测服务）

微信小程序形态的双页 H5：主营业务为试剂耗材和分析测试，发送CAS、货号、试剂名称即可出现产品信息，发送测试项目即可出现委托要求；也可报价、下单、查单、开票、售后。「我的」里看订单四态与服务入口。默认用本地规则引擎，无需大模型 Key。

## 本地运行

```bash
cp .env.example .env
npm install
npx prisma generate
npm run db:reset
npm run dev
```

浏览器打开 http://127.0.0.1:43127

- 客服：首页对话（示例：乙腈比价、乙腈和甲醇最优价、水质重金属、查订单）
- 我的：`/me`（含购物车 `/me/cart`，试剂与检测可同车结算；**申请开票** `/me/invoices`）
- 履约（内部发货/出报告）：`/ops`（目录检索/导入 + 知识库 + 折扣 + **检测报价 / 测试清单** + **用户管理** + **管理员账号**）。需先登录；报价卡展示原价与优惠价；检测报价单即选项清单；用户管理读写 Prisma `User`（非飞书）；管理员账号读写 `AdminUser`（与 C 端用户分离）。

### 申请开票（H5）

- 入口：`/me/invoices`（订单详情可带 `?orderId=` 预选）。
- 须关联已付款/已完成订单（可多选）；抬头与企业税号必填。
- 支持粘贴中文开票信息块自动识别填写；下方「抬头管理」可增删改、设默认。
- API：`GET/POST /api/invoices`；`GET/POST/DELETE /api/invoice-headers`。申请写入 `Invoice`（含订单 id 列表与抬头快照），抬头存 `InvoiceHeader`。

试剂耗材支持多品牌比价：先按名称找到货，再用 CAS 拉齐各品牌到岸价。**检测服务不参与比价，但可加入购物车，与试剂一并结算；多笔检测可同车付款。** 品牌对照见 `data/knowledge/brands.md`。

演示账号已写入种子数据（华东师范大学生命科学学院 / 林研）。

### 登录 / 注册（H5）

- 页面：`/login`、`/register`；「我的」未登录时显示登录/注册入口。
- 会话：浏览器 `localStorage` 存 `kx_userId` + `kx_token`；请求头带 `X-User-Id`（可选 `X-Auth-Token`）。
- API：`POST /api/auth/login`、`POST /api/auth/register`、`GET /api/auth/me`；购物车/订单等亦认 `X-User-Id`（无会话时回退演示用户 `user-demo`，客服对话仍可用演示用户）。
- **演示登录**：手机号 `13800138000`，密码 `demo1234`（种子用户 `user-demo`）。

### 履约台登录 / 管理员账号

- 页面：`/ops/login`；登录后进入 `/ops`。未登录访问 `/ops` 会跳转登录页。
- 会话：浏览器 `localStorage` 存 `kx_adminId` + `kx_ops_token`（与 C 端 `kx_userId` / `kx_token` 独立）；写操作请求头带 `X-Admin-Id` + `X-Ops-Token`。
- API：
  - `POST /api/ops/auth/login` — 用户名/密码登录
  - `GET /api/ops/auth/me` — 当前管理员
  - `GET/POST /api/ops/admins` — 列表 / 创建子管理员（需 `admins` 权限，仅超管）
  - `GET/PATCH/DELETE /api/ops/admins/[id]` — 详情 / 改权限·停用·重置密码 / 删除
- **演示超管**：用户名 `admin`，密码 `admin123`（种子可重置；生产请立即轮换）。
- **角色**：`super` 拥有全部板块；`sub` 仅见 `permissionsJson` 中勾选的板块。深链到无权限板块显示「无权限」。
- **权限 key（对应导航）**：

| key | 中文 |
| --- | --- |
| `overview` | 概览 |
| `orders` | 订单管理 |
| `users` | 用户管理 |
| `knowledge` | 数据库 |
| `catalog` | 商品目录 |
| `chem-hazard` | 危化目录 |
| `discounts` | 品牌折扣 |
| `sem` | 检测委托配置 |
| `pricing` | 检测报价 |
| `test-orders` | 测试清单 |
| `admins` | 管理员账号（仅超管，不可赋给子管理员） |

- 写接口（订单推进、折扣、目录导入、用户 CRUD、知识库写入、检测报价、结果 ZIP 等）需管理员会话；读接口演示可仍开放。

## 分析测试委托（可配置 intake）

检测项目用 **JSON schema** 驱动对话内委托卡片，而不是在 React 里为每个项目硬编码表单。

1. 在 `data/test-intakes/<id>.json` 新增定义（`testServiceId` 对齐 `TestService`，如 SEM → `t-sem` / `TS-SEM`，ICP-OES/MS → `t-icp-oes-ms` / `TS-ICP-OES-MS`）。
2. 字段 `type`：`text` | `number` | `single` | `multi` | `textarea` | `upload`；可设 `required`、`options`、`sections`、`visibleWhen`（条件显示）。
3. 可选 `sampleGroups.enabled`：多样品组（`sections[].scope` 为 `group` / `shared`），对话卡片支持「+ 新增样品组」。
4. 对话命中 `aliases`（如「SEM」「ICP」「ICP-OES/MS」「拉曼」「Raman」）时，本地引擎 / DeepSeek 工具 `start_test_intake` 打开 `kind: "intake"` 卡片。
5. 用户在卡片内点选、填写，并 `POST /api/intake/upload` 上传图片 / PDF / Word（存 `uploads/intake/`，gitignore 二进制）。
6. 「提交并报价」→ `submit_test_intake` / `POST /api/intake/submit` → **按选项计价**生成报价行项目（报价单即测试清单），委托摘要写入 `remark`。

已落地示例：

- SEM：`data/test-intakes/sem.json`，知识库 `data/knowledge/sem-*.md`
- ICP-OES/MS：`data/test-intakes/icp-oes-ms.json`，知识库 `data/knowledge/icp-oes-ms-*.md`（`showWhen`/`optionsByParent` 级联：样品类型→具体样本类型；样品形态固体/液体→有机物/溶剂/高盐/HF；前处理仅在「需要前处理=是」时必填）
- 拉曼光谱（Raman）：`data/test-intakes/raman.json`，知识库 `data/knowledge/raman-*.md`（测试类型→表面增强时显示纳米金属；测试点数「其他」时填写点数）

### 检测选项计价（SEM / ICP 及可扩展）

价格存在 `data/test-intakes/<id>.json` 的选项字段 `priceFen`（分），履约台「检测报价」可在线改价并保存。

**SEM 公式（单位：分）：**

```
qty      = max(1, answers.sampleCount)          # 或 pricing.quantityFieldId；多样品组为各组之和
baseFen  = schema.pricing.baseFen ?? TestService.priceFen
baseAmt  = baseFen × (pricing.basePerSample !== false ? qty : 1)
optAmt   = Σ 已选选项： (priceFen||0) × (perSample ? qty : 1)   # 多样品组按组分别累计
subtotal = baseAmt + optAmt
freight  = 0                                    # 纯检测委托通常无运费
tax      = round((subtotal + freight) × 0.13)
total    = subtotal + freight + tax
```

**ICP-OES/MS 按元素计价：**

```
元素费 = selectedElements.length × pricePerElementFen
  - OES 路径（ICPOES / 全元素 OES）：默认 3000 分/元素（¥30）
  - MS 路径（ICPMS / 全元素 MS）：默认 5000 分/元素（¥50）
测试项目选项 priceFen=0（卡片不展示 +¥）；前处理/平行等其它选项仍按选项价
subtotal = 元素费 + Σ其它选项；baseFen 默认 0
```

配置见 `pricing.elementPricing`；周期表字段 `type: "elementPicker"` / `selectedElements`。

**为新检测加选项价：**

1. 复制/新建 `data/test-intakes/<id>.json`，设置 `testServiceId` / `aliases` / `sections`。
2. 在需要计费的 `options[]` 项上加 `"priceFen": 3000`（元×100），可选 `"perSample": true`（×样品数）。
3. 可选 `pricing: { basePerSample, quantityFieldId, linePrefix, baseFen, elementPricing }`；不写 `baseFen` 则用目录 `TestService.priceFen`。
4. 样品数量字段加 `"pricingRole": "quantity"`（或靠默认 `sampleCount`）。
5. 履约台打开「检测报价」核对；「测试清单」可 `GET /api/ops/test-orders/[id]/download` 下载 Markdown。
6. **测试结果 ZIP**：履约台「测试清单」详情内「上传测试结果」→ `POST /api/ops/test-orders/[id]/result-zip`（仅 `.zip`，存 `uploads/test-results/`）；用户订单详情在报告就绪后显示「下载测试结果」→ `GET /api/orders/[id]/result-zip`（校验订单归属）。

实现：`src/lib/intake/pricing.ts` + `element-pricing.ts` + `helpers.ts`；对话卡片实时合计见 `IntakeCard`。

## 对接 Dify / FastGPT（可选）

不部署它们的引擎。把 `.env` 中 `AGENT_PROVIDER` 设为 `dify` 或 `fastgpt` 并填 Key。

- Dify：把 [`integrations/dify/openapi-tools.yaml`](integrations/dify/openapi-tools.yaml) 粘到自定义工具；人设见 [`integrations/prompts/system.md`](integrations/prompts/system.md)
- FastGPT：对话走 OpenAI 兼容接口；HTTP 节点对照 [`integrations/fastgpt/http-nodes.md`](integrations/fastgpt/http-nodes.md)
- 知识库：直接上传 [`data/knowledge`](data/knowledge) 下 Markdown

工具鉴权 Header：`Authorization: Bearer` + `TOOL_API_TOKEN`

## 百万级货盘架构（知识库 vs 目录索引）

不要把 100 万行放进 `data/knowledge/*.md` 或 LLM 上下文。知识库只放政策、取样、开票、短品牌说明。价格 / 库存 / CAS / 货号活在 **Product 目录索引**。

**品牌表按 CAS 导入；货号仅品牌内标识，CAS 跨品牌唯一对齐。**

当前演示（SQLite）：

1. **源数据**：货号仅品牌内唯一（`@@unique([brand, sku])`），跨品牌可重复；跨品牌对齐用 `cas`；无 CAS 时用 `compareGroup`（禁止编造 CAS）；另有 `brand`、`priceFen`、`discountPercent`。
2. **检索**：`src/lib/catalog-search.ts` 维护 FTS5（trigram），导入后重建。`search_catalog` 按名称/货号/CAS 命中某品牌行，`LIMIT 20–50`。
3. **比价**：名称命中 → 读 CAS → `compareByCas` / `WHERE cas = ?` 拉齐各品牌；同 CAS 再按包装分组。无 CAS 才走 `compareGroup`。禁止全表扫描。
4. **导入**：xlsx/csv/md（品牌、货号、现价、Cas编号…）→ 按 **品牌+货号** upsert，写入规范化 CAS（包装变体靠 packSize 区分）。履约台 `POST /api/ops/catalog-import`；种子导入阿拉丁 Sheet1_001 + 演示乙腈多品牌（同 CAS `75-05-8`，货号可跨品牌重复）。演示上限 2 万行/次。
5. **报价**：只用索引行的 `priceFen` + 折扣 + 运费规则，模型不得编价格。
6. **到 100 万**：同一套 API 换成 Postgres（GIN / `pg_trgm`）或 Typesense/Meilisearch sidecar。

履约台打开 http://127.0.0.1:43127/ops 可检索目录、导入分片表。

## 中国官方化学品目录（危化判定）

按 **规范化 CAS**（及中文名别名）匹配国家公开目录，给商品打标签：危化 / 易制毒一~三类 / 易制爆 / 剧毒 / 特别管控；IECSC 为现有物质子集。

| listCode | 目录 | 行数约 | 来源要点 |
| --- | --- | --- | --- |
| WHP | 危险化学品目录（2015）+ 柴油补充 | ~2829 | 十部门公告；结构化镜像 [chemtools whp2015](https://chemtools.cn/whp/whp2015.html)；官方 MEM 公告入口 |
| YZD | 易制毒条例附表 + 增补至 2025-06 | ~49 | [国务院公报条例](https://www.gov.cn/gongbao/content/2005/content_91170.htm)；CAS 对照高校公开整理版 |
| YZB | 易制爆危险化学品名录（2021） | ~74 | 公安部 2021 年版；高校 HTML/PDF 结构化 |
| JUDU | 剧毒（危化目录「剧毒」备注） | ~148 | 同 WHP 备注字段 |
| TEGUAN | 特别管控危险化学品目录（第一版） | 20 | [应急管理部等 2020 年第 3 号](https://www.mem.gov.cn/gk/zfxxgkpt/fdzdgknr/202012/t20201207_374272.shtml) |
| IECSC | 中国现有化学物质名录 | 子集 ~2.7k | [生态环境部名录页](https://www.mee.gov.cn/ywgz/gtfwyhxpgl/hxphjgl/wzml/)；**非全量**，`possiblyNewChemical` 不主动误报 |

- 数据：`data/chem-lists/*.json` + `SOURCES.json`；大体积 `raw/` 已 gitignore  
- 模型：`ChemInventoryEntry`（Prisma）  
- 导入：`npm run db:import-chem-lists`（seed 结束也会跑）  
- 判定库：`src/lib/chem-hazard.ts`（多目录可同时命中；严重度：剧毒/特控 > 易制毒/易制爆 > 危化 > IECSC）  
- API：`GET /api/chem-hazard?cas=67-64-1`；`?stats=1`；`?browse=1&listCode=YZD`  
- 工具：`GET/POST /api/tools/chem_hazard`；比价结果带 `chemTags`；履约台「危化目录」  
- **免责声明**：辅助运营/合规 UX，**非法律意见**；以主管部门最新官方文本为准。未编造 CAS。

## 替换你的资料

- **知识库**：履约台粘贴或上传政策类 `.md` / `.txt` / `.pdf`。带货号/现价的产品表走 **商品目录索引**，不要当 RAG 语料。
- **商品目录**：`POST /api/ops/catalog-import` 上传分片 xlsx（如 Sheet1_split_5000），或编辑 `prisma/seed.ts` 后 `npm run db:reset`。
- **人设 / Dify 工具 / FastGPT HTTP 节点**：见 `integrations/`。
- **飞书运营后台（可选）**：通知 / Bitable 货盘同步 / 审批草图见 [`integrations/feishu/README.md`](integrations/feishu/README.md)；交易与 CAS 检索仍在本系统。

对话默认走 DeepSeek（`.env` 中 `AGENT_PROVIDER=deepseek`）。无 Key 或调用失败时回退本地规则引擎。
