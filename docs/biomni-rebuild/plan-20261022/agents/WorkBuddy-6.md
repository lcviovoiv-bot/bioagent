# WorkBuddy-6 / WB-TOOLS-08：工具真实可运行状态只读查询

签发 2026-10-23；V2.9。状态 assigned_awaiting_ack，不表示已经运行。

上包 PR #226，head `e44ecddf25218375100786ffc84875b5d62bfacf`，登记待审，未声明验收通过。

新分支 `workbuddy/bioagent-tool-readiness-20261023`；冻结代码起点 `2cf55633708cf5b1fd02153eb925ddd8cded4779`；PR 目标 `main`。

## 范围与验收

1. 新增平台管理员只读 API，基于真实 registry/inventory/source lock 和现有执行记录投影，支持有界分页/搜索/状态。不得改 central registry/engine/retrieval 或 schema。
2. 明确区分已登记、原生实现、路由待批准、依赖未知/缺失、有限环境验证；目录数量、一次同名运行或静态版本字符串不能证明全部工具可运行。
3. 执行证据必须对应工具版本、环境与来源；现有 DB 缺证据就返回 unknown/unverified，不新增假指标、不把测试通过当生产验证。
4. 安全白名单字段，不返回原始 prompt、参数、错误、路径/URI、密钥。覆盖撤权、异常、畸形查询、缺版本证据与不同环境版本不串用。
5. 可选 Python 仅用 stdlib importlib.metadata 做显式有界依赖版本清单；禁止自动安装/联网下载/重型科学 import/执行/GPU 探测。临时数据库测试和原库 sentinel 均留证。

## 独占文件

- `src/lib/agent/biomni/tool-readiness.ts`
- `src/app/api/ops/biomni/tool-readiness/route.ts`
- `tests/biomni-tool-readiness.test.ts`
- `scripts/biomni-audit/tool-dependency-inventory.py`
- `tests/test_tool_dependency_inventory.py`
- `docs/biomni-rebuild/evidence/wave4-20261023/workbuddy-6/`

## 执行与交付

先读仓库 AGENTS、相关已安装 Next 文档及最新 39 号启动令。不得自动下载依赖、字体或运行时；不得操作生产数据库、支付、HPC 或实际模型付费调用。不能覆盖其他执行者改动。15 号台账由主控唯一写入。

回执：owner / task / branch / 完整 base SHA / 独占文件确认 / 依赖；主控登记后执行。每个身份同一时间只写一个任务，上一包审查发现问题先修，不把缺陷修正混入新功能。

交付独立 draft PR、完整 head SHA、文件清单、可复跑命令、逐项结果及未验证项。测试使用已安装工具与私有临时库，数据库 URL 在 import singleton 前设置；保留原库 sentinel。没有浏览器/真实 Linux/真实科学输入就明确未验证。不得把单元测试或 CI 全绿等同科学或生产闭环。

使用独立工作树和绝对临时数据库。Prisma Client 生成目录必须独立，不得改写其他工作树共用的 node_modules 或生成客户端；不能隔离时停止该生成步骤并回报。
