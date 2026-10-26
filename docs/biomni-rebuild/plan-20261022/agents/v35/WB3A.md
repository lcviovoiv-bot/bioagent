V3.6 主控更新（2026-10-24）：本包已独立复审并合入 main，不要重复实施。

集成代码基线 `47a3fddc0f9975cdddfd307bff68a2fdf88e17e4`，参见[本轮收口与放行](../../52_四包后继放行与收口.md)。以下 V3.5 原始范围与验收约束继续有效；其中旧基线/排队状态仅为历史。

# WB3A / WorkBuddy-3：真实站内通知持久模型与API

V3.5 / 2026-10-23。状态只在15号登记。

基线main `67553d5183a18710f713d6b20aea49c08f604c03`。可回执申领后开始。

建议分支 `workbuddy/bioagent-v35-wb3a-20261023`；目标main。

## 目标与范围

最小站内通知 API 与真实增量 schema migration

现有入口：prisma/schema.prisma 无 Notification 模型；src/lib/ops/biomni/catalog.ts 的 notifications 项指出缺用户通知记录。src/lib/ops/notify-feishu.ts 是运维通知，不能证明用户收到外部消息。增量 SQLite 应用器已存在于 scripts/apply-biomni-schema.py，隔离测试是 tests/test_biomni_migration.py。

主控批准的最小模型：NotificationTemplate(id,key唯一,title,body,enabled,createdAt,updatedAt)；NotificationDelivery(id,templateId可空,recipientUserId,organizationId可空,eventKey,channel仅in_app,status仅recorded,title/body快照,createdAt,readAt可空)，幂等唯一键(recipientUserId,eventKey)，同键不同内容必须409。title≤256字符、body≤16384字符，纯文本；模型不包含邮件/短信sent。模板与站内记录创建仅平台super，组织目标须验证真实DB成员；用户只能读取/标已读自己的当前组织授权记录。读取使用稳定cursor/有限take，标已读幂等，跨租户/未知统一不泄露。新增表外不得改既有实体/约束，不借机实现coupon。增量SQL须接到真实apply-biomni-schema.py，保留它的SQL精确白名单和所有旧门禁；新SQL只允许新模型/索引。隔离已有数据升级、重复应用、篡改SQL拒绝、事务回滚、生成client/API一致、sentinel不变均实测。catalog只能标partial并说明in_app，不得把站内记录写成外部送达；本包无通知中心前台UI。

## 唯一允许修改的文件

- `prisma/schema.prisma`
- `prisma/sql/20261023_notification_inbox_v1.sql`
- `scripts/apply-biomni-schema.py`
- `src/lib/notifications/service.ts`
- `src/app/api/notifications/route.ts`
- `src/app/api/notifications/[id]/route.ts`
- `src/app/api/ops/biomni/notification-templates/route.ts`
- `src/app/api/ops/biomni/notification-deliveries/route.ts`
- `src/lib/ops/biomni/catalog.ts`
- `src/lib/ops/biomni/console-data.ts`
- `tests/notifications-api.test.ts`
- `tests/test_notification_migration.py`
- `docs/biomni-rebuild/evidence/v35-20261023/WB3A/`

其他文件均只读；发现必须跨界的真实缺陷，提交最小复现给主控，不擅自扩域。

## 验收与证据

运行通知API真实隔离库测试、迁移脚本Python测试、既有增量迁移回归、prisma validate及私有client生成后的tsc。

## 通用执行与交付门禁

你不是独自在仓库：只改本包精确allowlist，不reset/clean或覆盖他人改动。先回执owner、task、绝对worktree路径、分支、40位base SHA及文件锁；发布任务不等于已申领。每个身份同时只写一个包，A完成且主控审查合并、释放锁并重签完整base后才启动B。跨包前置未到时可登记阻塞，不自行放开。

用户2026-10-23明确允许安装任务必要依赖。优先现有工具；记录包名/版本/用途/lock变化。除WB2B外不得改共享package/lock，可在各自外部临时目录安装测试工具，不污染他人node_modules；Prisma生成目录私有。不得更新Codex、OS、生产服务或购买付费服务。浏览器/开发测试依赖可按需安装。

临时DATABASE_URL必须在任何app/db/auth/route导入之前设置，再动态import；继承的sentinel库字节和目录不可变。禁止真实生产/HPC提交、实际资金、付费模型、外部邮件/短信发送。只读生产检查也不是本轮所需，不主动连接。不存在的真实输入/环境/能力保持unverified或blocked。

交付单包PR：完整base/head、git diff --name-status、实际命令/退出码、负例、测试数量/skip原因和未验事项；commit含[skip ci]，本地适用检查通过后自动push本人分支并开PR。由主控精确复审和组合通过后串行自动合main，不需再申请用户许可。不得自行合并，或冒称全量agent-guards/云CI/真实浏览器/真实科学运行通过。结构台账仅主控写15号。

## 最低检查命令

新增测试文件由本包实现后再执行；下列是要求，不是已通过声明。私有Prisma client与隔离DATABASE_URL须先准备好。

- `python -B -m unittest discover -s tests -p test_notification_migration.py -v`
- `node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/notifications-api.test.ts`
- `node node_modules/prisma/build/index.js validate`
- `node node_modules/typescript/bin/tsc --noEmit --incremental false`
