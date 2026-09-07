# FastGPT HTTP 节点对照

对话接口（OpenAI 兼容）：

`POST {FASTGPT_BASE_URL}/v1/chat/completions`

Header: `Authorization: Bearer {FASTGPT_API_KEY}`

在工作流中用 HTTP 节点调用本系统工具（Header 同样带 `Authorization: Bearer {TOOL_API_TOKEN}`）：

| 能力 | 方法 | URL |
| --- | --- | --- |
| 检索知识库 | GET | `/api/tools/search_knowledge?q={{query}}` |
| 搜目录（按名称） | GET | `/api/tools/search_catalog?q={{query}}` |
| 比价（优先 CAS） | GET/POST | `/api/tools/compare_catalog?cas={{cas}}` |
| 商品 | GET | `/api/tools/get_product?id={{id}}` |
| 检测项目 | GET | `/api/tools/get_test_service?id={{id}}` |
| 购物车 | GET | `/api/tools/list_cart` |
| 加购 | POST | `/api/tools/add_to_cart` |
| 购物车比价 | POST | `/api/tools/compare_cart` |
| 购物车结算 | POST | `/api/tools/checkout_cart` |
| 报价 | POST | `/api/tools/create_or_update_quote` |
| 下单 | POST | `/api/tools/confirm_quote_to_order` |
| 查单 | GET | `/api/tools/get_order?id={{orderId}}` |
| 支付 | POST | `/api/tools/mock_pay` |
| 开票 | POST | `/api/tools/apply_invoice` |
| 售后 | POST | `/api/tools/apply_after_sale` |

知识库：直接上传仓库 `data/knowledge/*.md`（退货、开票、冷链、取样、FAQ、多品牌对照 brands.md）。
