# WorkBuddy-3 / WB-AUDIT-05：审计故障修正移植到 main

签发 2026-10-23；V2.9。状态 assigned_awaiting_ack，不表示已经运行。

上包 PR #224，head `6ec6f01d23574e6ddc86d0b5162f48ee458702cd`，登记待审，未声明验收通过。

新分支 `workbuddy/bioagent-audit-main-fix-20261023`；冻结代码起点 `2cf55633708cf5b1fd02153eb925ddd8cded4779`；PR 目标 `main`。

## 范围与验收

1. 复用 #211 已审修正思路，只移植所列源文件和测试；不合并冲突的旧分支、计划或 workflow。参考旧修正 19cf6c3fce729cb9c6faa8c9986992d5c3555cab。
2. 当前 main create 失败后的 findUnique 仍可能再次抛错。覆盖 create 和 lookup 双故障，维持稳定错误与 fail-closed；授权拒绝仍 403，不因审计失败放行、不暴露组织存在性。
3. 对 enum、标识和长度做运行时边界校验；重复事件/并发唯一键区分真实幂等和数据库故障。固定错误码，不向客户端返回 DB 原始错误。
4. 隔离 SQLite 环境先设置绝对 DATABASE_URL 后动态 import singleton；双故障、权限拒绝、logger 脱敏与回归均可复跑，原库 sentinel 不变。
5. 不碰 billing-integration 测试、schema/迁移、auth 或 logger 其他调用方；需要调用方修改交主控最小补丁建议。

## 独占文件

- `src/lib/organizations/scoped-audit.ts`
- `tests/organization-audit-logger.test.ts`
- `tests/organization-scoped-api.test.ts`
- `tests/organization-audit-schema.test.ts`
- `docs/biomni-rebuild/evidence/wave4-20261023/workbuddy-3/`

## 执行与交付

先读仓库 AGENTS、相关已安装 Next 文档及最新 39 号启动令。不得自动下载依赖、字体或运行时；不得操作生产数据库、支付、HPC 或实际模型付费调用。不能覆盖其他执行者改动。15 号台账由主控唯一写入。

回执：owner / task / branch / 完整 base SHA / 独占文件确认 / 依赖；主控登记后执行。每个身份同一时间只写一个任务，上一包审查发现问题先修，不把缺陷修正混入新功能。

交付独立 draft PR、完整 head SHA、文件清单、可复跑命令、逐项结果及未验证项。测试使用已安装工具与私有临时库，数据库 URL 在 import singleton 前设置；保留原库 sentinel。没有浏览器/真实 Linux/真实科学输入就明确未验证。不得把单元测试或 CI 全绿等同科学或生产闭环。

使用独立工作树和绝对临时数据库。Prisma Client 生成目录必须独立，不得改写其他工作树共用的 node_modules 或生成客户端；不能隔离时停止该生成步骤并回报。
