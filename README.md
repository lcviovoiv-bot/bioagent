# 科析智能客服（试剂耗材 + 检测服务）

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
- 我的：`/me`（含试剂耗材购物车 `/me/cart`）
- 履约（内部发货/出报告）：`/ops`（目录检索/导入 + 知识库政策文档 + 折扣）。报价卡展示原价与优惠价。

试剂耗材支持多品牌比价：先按名称找到货，再用 CAS 拉齐各品牌到岸价。**检测服务不参与比价、不进购物车。** 品牌对照见 `data/knowledge/brands.md`。

演示账号已写入种子数据（华东师范大学生命科学学院 / 林研）。

## 对接 Dify / FastGPT（可选）

不部署它们的引擎。把 `.env` 中 `AGENT_PROVIDER` 设为 `dify` 或 `fastgpt` 并填 Key。

- Dify：把 [`integrations/dify/openapi-tools.yaml`](integrations/dify/openapi-tools.yaml) 粘到自定义工具；人设见 [`integrations/prompts/system.md`](integrations/prompts/system.md)
- FastGPT：对话走 OpenAI 兼容接口；HTTP 节点对照 [`integrations/fastgpt/http-nodes.md`](integrations/fastgpt/http-nodes.md)
- 知识库：直接上传 [`data/knowledge`](data/knowledge) 下 Markdown

工具鉴权 Header：`Authorization: Bearer` + `TOOL_API_TOKEN`

## 百万级货盘架构（知识库 vs 目录索引）

不要把 100 万 SKU 放进 `data/knowledge/*.md` 或 LLM 上下文。知识库只放政策、取样、开票、短品牌说明。价格 / 库存 / CAS / 货号活在 **Product 目录索引**。

当前演示（SQLite）：

1. **源数据**：货号仅品牌内唯一（`@@unique([brand, sku])`），跨品牌可重复；跨品牌对齐用 `cas`；无 CAS 时用 `compareGroup`；另有 `brand`、`priceFen`、`discountPercent`。
2. **检索**：`src/lib/catalog-search.ts` 维护 FTS5（trigram，中文子串尽力而为），导入后重建。查询 `LIMIT 20–50`，失败则 LIKE。Agent 工具 `search_catalog(q, brand?, limit)` 只回顶部命中。
3. **比价**：名称检索命中某一品牌后读取 CAS，`compareByCas` / `compare_catalog?cas=` 用 `WHERE cas = ?` 拉齐各品牌（忽略空 CAS）。有 CAS 时优先于 `compareGroup`。无 CAS 耗材仍按 compareGroup。同一 CAS 多种包装按 packSize 对齐，其它包装作相关规格。禁止百万行扫描。
4. **导入**：xlsx/csv/md 表头映射（货号、现价、Cas编号…）→ upsert。履约台 `POST /api/ops/catalog-import`，或上传带货号列的 Excel 到知识库接口（会写入目录 + 一条备忘，不再拆 13 篇 Markdown）。种子会导入已有的阿拉丁 Sheet1_001 拆表（约 5k）。演示上限 2 万行/次。
5. **报价**：只用索引行的 `priceFen` + 折扣 + 运费规则，模型不得编价格。
6. **到 100 万**：同一套 API 换成 Postgres（GIN / `pg_trgm`）或 Typesense/Meilisearch sidecar。不要一上来上 Elasticsearch，除非已有运维理由。

履约台打开 http://127.0.0.1:43127/ops 可检索目录、导入分片表。

## 替换你的资料

- **知识库**：履约台粘贴或上传政策类 `.md` / `.txt` / `.pdf`。带货号/现价的产品表走 **商品目录索引**，不要当 RAG 语料。
- **商品目录**：`POST /api/ops/catalog-import` 上传分片 xlsx（如 Sheet1_split_5000），或编辑 `prisma/seed.ts` 后 `npm run db:reset`。
- **人设 / Dify 工具 / FastGPT HTTP 节点**：见 `integrations/`。

对话默认走 DeepSeek（`.env` 中 `AGENT_PROVIDER=deepseek`）。无 Key 或调用失败时回退本地规则引擎。
