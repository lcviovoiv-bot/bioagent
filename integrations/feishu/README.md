# 飞书作为运营后台 / 协同层（草图）

结论：**能结合**。飞书适合做运营录入、群通知、审批与知识协同；**不适合**单独扛百万 CAS 检索与报价/订单状态机。交易真相仍在本系统 Prisma（SQLite→Postgres），客服热路径仍走 `/api/chat` + Product 索引。

当前履约台：http://127.0.0.1:43127/ops（可与飞书并行）。

## 能否当数据库

**一句话**：飞书可作为运营侧的用户/订单管理界面与部分数据台账，**不建议**作为唯一交易数据库。可行组合是「飞书管运营视图 + 本系统（Prisma / 正规 DB）管账本」。

### 能做多少

| 场景 | 结论 |
| --- | --- |
| 用户管理看板 | 可行：通讯录 / Bitable 客户档案做实验室客户视图；登录态、默认地址仍在本系统（或后续微信身份） |
| 订单管理看板 | 可行：Bitable 订单表 + 状态列做履约视图；**写入权威**仍是 Prisma `Order`，单向同步到飞书展示 |
| 运营改状态回写 | 可选：飞书改状态 → webhook → 本系统；必须有冲突策略与幂等键（`orderId`） |
| 货盘录入 | 可行：Bitable 录入 → `catalog-import` → Product/FTS（见 Phase B） |
| 唯一交易库 | **不建议** |

### 若强行飞书当唯一 DB 的问题

对照本仓库模型（`User` / `Address` / `Product` / `CartItem` / `Quote`+`QuoteItem` / `Order`+`OrderItem` / `Payment` / `Shipment`）与 `src/lib/tools.ts` 状态机（`pending_pay` → `pending_ship`|`awaiting_sample` → … → `completed`；`mockPay` / `opsAdvance` 等）：

1. **无 ACID 多表事务**：下单需同时写 Order、OrderItem、改 Quote、可选扣库存；支付要幂等写 Payment + 改状态。Bitable 无跨表事务，并发下易半成功。
2. **订单状态机一致性**：状态守卫在应用层（如非 `pending_pay` 不可付）；表格人手改列无法保证合法迁移，双向同步易打架。
3. **关联查询弱**：用户–地址–订单–明细–支付–物流是多跳 join；Bitable 靠关联字段/查找，复杂列表与客服工具链成本高。
4. **百万商品 CAS 检索**：单表记录常见上限约 **2 万行/表**，读接口约 **20 次/秒**、写约 **50 次/秒**，且同文档写宜串行；无法替代 Product FTS / 百万货盘检索。
5. **聊天热路径延迟**：`/api/chat` 工具直接查本地库；每次 `search_catalog` 打飞书 API 会叠加 RTT + 限流，不可用。
6. **备份 / 审计 / 类型**：开放平台限流（如 1254290）、字段类型偏弱（金额「分」易被浮点/文本弄脏），合规审计不如自有 DB。

### 推荐主从

- **Source of truth**：Prisma（SQLite → Postgres）上的 User / Order / Quote / Payment / Cart / Product。
- **飞书**：管理平台 UI（用户档案、订单看板）+ 群通知 / 审批；默认 **本系统 → 飞书单向镜像**；若运营回写，明确主从与冲突策略。
- **明确不要**：把 Product 百万行放进 Bitable，或每次 `search_catalog` 打 Bitable。

## 能力对照

| 飞书能力 | 本项目用途 | 对接方式 |
| --- | --- | --- |
| 多维表格 Bitable | 运营录入品牌货盘、订单看板（只读镜像） | 记录变更事件 `drive.file.bitable_record_changed_v1` 或定时拉取 → 映射行 → `POST /api/ops/catalog-import` |
| 机器人 + 事件订阅 | 新订单/转人工通知到履约群；卡片按钮链回 `/ops` | `im/v1/messages` 发群；订阅 `im.message.receive_v1`（可选） |
| 云文档 / Wiki | 政策、取样、开票说明 | 导出或 `docx` raw_content → 写入 `data/knowledge/*.md`（勿把货盘表当 RAG） |
| 审批 | 危化发货、大额报价 | 创建审批实例；通过/驳回回调后再改 Order/Quote |

开放平台文档入口：https://open.feishu.cn/document/

## 不该只放在飞书里

- **高 QPS CAS / FTS**：继续 `Product` + FTS5（日后 Postgres/Typesense），见仓库 README「百万级货盘」。
- **报价/订单状态机**：`Quote` / `Order` / `Shipment` 以 Prisma 为准；Bitable 最多做看板镜像，双向同步需幂等键（`brand+sku` / `orderId`）。
- **对话延迟路径**：聊天工具直接查库，不经飞书往返。

## 分阶段架构

### Phase A（第一刀，推荐先做）

`/ops` 保留。自建应用开机器人能力，环境变量注入密钥。

钩子（实现时）：

1. `confirm_quote_to_order` / 支付成功后 → 飞书群发卡片（订单号、金额、危化标记、打开 `/ops` 链接）。
2. `handoffToHuman`（现返回 `HUM-xxxxxx`）→ 同群 @值班人 + reason。

无需 Bitable；验证通知链路与权限即可。

### Phase B

Bitable「品牌货盘」表字段建议对齐导入器：`brand`、`sku`、`name`、`cas`、`spec`/`packSize`、`price`、`stock`、`hazardous` 等。

同步草图：

```
Bitable 行变更 / 定时 cron
  → tenant_access_token
  → 列出变更记录，按 brand+sku 规范化
  → 生成与 catalog-import 相同的行结构（或临时 xlsx/csv）
  → POST /api/ops/catalog-import（或抽 upsertCatalogRows 内部调用）
  → 重建 FTS
```

订单看板：本系统 **推送** 状态到 Bitable（单向），避免运营在表格里改状态与 Prisma 打架。

### Phase C（可选）

非工程同学用 Bitable 看板 + 审批替代部分薄 UI；`/ops` 仍作工程兜底与导入调试。

## 环境变量（勿提交真实值）

```bash
FEISHU_APP_ID=
FEISHU_APP_SECRET=
FEISHU_VERIFICATION_TOKEN=   # 事件订阅校验
FEISHU_ENCRYPT_KEY=          # 可选，加密推送
FEISHU_OPS_CHAT_ID=          # 履约通知群 chat_id
FEISHU_BITABLE_APP_TOKEN=    # 多维表格 app_token
FEISHU_BITABLE_TABLE_ID=     # 货盘数据表 table_id
FEISHU_APPROVAL_CODE=        # 可选，危化/大额审批定义 code
```

权限（按阶段勾选）：`im:message`、`im:message:send_as_bot`、群相关；Bitable 用 `bitable:app`；审批用 `approval:approval`；云文档按需 `docs:doc` / `wiki:wiki`。

密钥只放 `.env` / 部署 Secret，**永不 commit**。

## 与现有 API 的衔接点

| 本系统 | 飞书侧 |
| --- | --- |
| `POST /api/ops`（发货/收样/出报告） | 状态变更后更新群卡片或 Bitable 看板行 |
| `POST /api/ops/catalog-import` | Bitable → 同步目标 |
| `POST /api/knowledge` + `data/knowledge` | 云文档导出/拉取同步目标 |
| `handoff_to_human` | 机器人告警 |
| `GET/POST /api/ops/discounts` | 可选：折扣变更走飞书审批后再写回 |

## 第一刀验收

1. 配置 `FEISHU_APP_ID` / `FEISHU_APP_SECRET` / `FEISHU_OPS_CHAT_ID`。
2. 下一笔演示订单或一次「转人工」能在履约群收到卡片。
3. 确认聊天搜货仍只打本地 Product，不依赖飞书可用性。
