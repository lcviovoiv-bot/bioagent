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
- 履约（内部发货/出报告）：`/ops`（知识库可粘贴 Markdown 或上传 .md / .txt / .pdf / .xlsx / .xls）。履约台可按品牌/商品设折扣，报价卡展示原价与优惠价。

试剂耗材支持多品牌比价：客服按含运含税到岸价给出最优组合卡片，可下单或加入购物车。**检测服务不参与比价、不进购物车。** 品牌对照见 `data/knowledge/brands.md`。

演示账号已写入种子数据（华东师范大学生命科学学院 / 林研）。

## 对接 Dify / FastGPT（可选）

不部署它们的引擎。把 `.env` 中 `AGENT_PROVIDER` 设为 `dify` 或 `fastgpt` 并填 Key。

- Dify：把 [`integrations/dify/openapi-tools.yaml`](integrations/dify/openapi-tools.yaml) 粘到自定义工具；人设见 [`integrations/prompts/system.md`](integrations/prompts/system.md)
- FastGPT：对话走 OpenAI 兼容接口；HTTP 节点对照 [`integrations/fastgpt/http-nodes.md`](integrations/fastgpt/http-nodes.md)
- 知识库：直接上传 [`data/knowledge`](data/knowledge) 下 Markdown

工具鉴权 Header：`Authorization: Bearer` + `TOOL_API_TOKEN`

## 替换你的资料

- **知识库**：在履约台 `/ops` 可粘贴 Markdown 或上传文件（`.md` / `.txt` / `.pdf` / `.xlsx` / `.xls`，单文件 ≤ 10MB）。上传会抽成 Markdown 写入 `data/knowledge/`（文件名形如 `时间戳-标题.md`）。Excel 只读第一个工作表，行数较多时会拆成多篇。也可把 Markdown 直接放到该目录。客服会检索这些内容回答政策、取样、开票等问题。
- **商品目录**：编辑 `prisma/seed.ts` 后执行 `npm run db:reset`。
- **人设 / Dify 工具 / FastGPT HTTP 节点**：见 `integrations/`。

对话默认走 DeepSeek（`.env` 中 `AGENT_PROVIDER=deepseek`）。无 Key 或调用失败时回退本地规则引擎。
