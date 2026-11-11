# BioAgent Pro 上线记录（2026-11-10）

## 交付内容

1. **升级到 Pro 弹窗**（`src/components/workbench/biomni/pro-upgrade-dialog.tsx`）
   - 结构、字号、间距、按钮网格按 Biomni 抓取页 `_ui_capture/pages/ui__upgrade_pro.html` 复刻；
   - 配色沿用项目的 DSH 蓝主题（不重新引入上游柠檬绿）；
   - 人民币同额计费：¥100/月、¥1,000/年（折合 ¥83.34/月，送 2 个月），徽标「最超值」；
   - 入口在「设置 → 用量与账单」，Pro 用户显示续订与到期日。

2. **支付宝 / 微信 Pro 付款页**（`/upgrade`）
   - 套餐卡、订单摘要、支付宝与微信支付选择；
   - 调 `POST /api/pro/checkout` 创建真实 `PaymentOrder`，并写入 `ProCheckout`；
   - 支持扫码（微信 Native）与跳转（支付宝 / 微信 H5），付款后轮询订阅状态；
   - 生产环境 `LIVE_PAYMENTS=1`，使用已配置的支付宝/微信商户号。

3. **订阅与权益**
   - 新增 `ProCheckout`、`ProSubscription`、`SubscriptionUsage`、`JobPriority` 四张表；
   - 付款回调（`creditVerifiedNotify`）与沙箱确认路径均识别 Pro 订单，开通 30/365 天，**不**把订阅款计入钱包余额；
   - 续订从当前 `endsAt` 顺延；
   - `GET /api/pro/subscription` 返回套餐、到期日与当日用量。

4. **Biomni 口径的用量计量**
   - 按底层 LLM + 算力实际消耗计量：`fen-equivalent × 5` 积分；
   - 分析任务在结算时计入 `TaskBill.actualFen`（算力 + token + 流水线价）；
   - 未绑定任务的会话按本轮 `tokenFen` 计入；
   - Asia/Shanghai 每日 00:00 重置；
   - 免费 500 积分/天（¥1），Pro 5,000 积分/天（¥10），严格 10 倍。

5. **准入限制**
   - 新分析任务：日额度用尽后拒绝到次日重置（`daily_usage_limit_reached`）；并发 1（Free）/ 3（Pro）；
   - HPC 拉取代理优先领取 `JobPriority=10` 的 Pro 任务；
   - 与 Biomni 的差别：未实现付费插队队列；预付钱包与订阅额度保持分离，文档已写明。

## 部署步骤（腾讯云 `1.117.65.211`）

```bash
# 1. 备份
sudo -u biogenius /opt/biogenius/backup-db.sh
sudo tar czf /opt/biogenius/backups/next-before-pro-$(date +%Y%m%d-%H%M%S).tgz -C /opt/biogenius/app .next

# 2. 代码与依赖
sudo -u biogenius git -C /opt/biogenius/app fetch origin
sudo -u biogenius git -C /opt/biogenius/app reset --hard <release-sha>
cd /opt/biogenius/app && sudo -u biogenius npx prisma generate

# 3. 数据库增量（只加表/列）
sudo -u biogenius env DATABASE_URL='file:./dev.db' node /opt/biogenius/app/scripts/apply-pro-migration.mjs

# 4. 发布构建产物
rsync -a --delete --exclude '/cache/' ~/next-ship/ /opt/biogenius/app/.next/
sudo chown -R biogenius:biogenius /opt/biogenius/app/.next
sudo systemctl restart biogenius biogenius-gateway
```

`.next` 由本地 `node deploy/tencent-cloud/release-provenance.mjs build` 生成，需在工作区干净时执行。

## 上线后验收

| 检查 | 预期 |
| --- | --- |
| `https://bioagent.cloud/upgrade` | 200，套餐与支付方式可见 |
| `https://bioagent.cloud/pricing` | Pro 按钮跳 `/upgrade`，价格为 ¥100 / ¥83.34 / ¥1,000 |
| 登录后 `GET /api/pro/subscription` | `plan` 为 `free` 或 `pro`，含 `usage` |
| 设置 → 用量与账单 → 升级 | 弹窗为图 1 版式，按钮进付款页 |
| `POST /api/pro/checkout`（支付宝/微信） | 返回 `order` + `checkout`，金额 10000/100000 分 |
| 沙箱：`POST /api/payments/:id/complete` | 订单 paid、生成订阅、钱包余额不变 |
| 生产：支付 1 元测试单 | 仅在 staging/人工确认后执行；真实 Pro 单需与财务核对 |

## 回滚

1. `sudo -u biogenius git -C /opt/biogenius/app reset --hard <previous-sha>`；
2. `npx prisma generate`；
3. 解压上一步的 `.next` 备份；
4. 数据库新增表可保留（旧代码不读），无需删除；`JobPriority` 与 `Job.priority` 均有默认值或不被旧代码读取；
5. `systemctl restart biogenius biogenius-gateway`，按上表复测。
