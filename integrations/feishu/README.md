# 飞书作为运营后台 / 协同层（草图）

结论：**能结合**。飞书适合做运营录入、群通知、审批与知识协同；**不适合**单独扛百万 CAS 检索与报价/订单状态机。交易真相仍在本系统 Prisma（SQLite→Postgres），客服热路径仍走 `/api/chat` + Product 索引。

当前履约台：http://127.0.0.1:43127/ops（可与飞书并行）。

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
