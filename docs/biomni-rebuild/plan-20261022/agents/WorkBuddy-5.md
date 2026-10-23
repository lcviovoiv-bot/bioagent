# WorkBuddy-5 / WB-REPORT-07：真实运行报告 JSON 与 HTML

签发 2026-10-23；V2.9。状态 assigned_awaiting_ack，不表示已经运行。

上包 PR #227，head `9f206d789772f6f1a1f7bca0ba3d8a4848aa71f2`，登记待审，未声明验收通过。

新分支 `workbuddy/bioagent-run-report-20261023`；冻结代码起点 `2cf55633708cf5b1fd02153eb925ddd8cded4779`；PR 目标 `main`。

## 范围与验收

1. 新增只读运行报告端点，按实际 store/ownership API 读取固定 run/revision、事件和已验证产物引用；JSON 与自包含 HTML 使用同一来源结构。先核对现有能力，不凭任务描述假设方法存在。
2. 结果包含状态、证据范围与缺失项；失败/取消/未执行不得输出成功科学结论。不能从文件名或静态例子生成基因、FDR、token 或账务数字。
3. owner/project/run 全链路校验，HTML 全部转义、附件名/响应头安全、private no-store/nosniff；去掉主机路径、source URI、凭据、私有推理和原始工具参数。
4. 固定产物 id/hash 与报告来源，读取边界/文件变更/坏 JSON/大整数/恶意 HTML/跨归属负例；若不能校验实际字节，只标引用未核验，不声称 verified。
5. 不编辑既有 ZIP、SSE、artifact storage 或核心 store；不执行科学工具/HPC，不引入 PDF 或其他依赖。API 测试在临时库完成。

## 独占文件

- `src/lib/agent/runtime/run-report.ts`
- `src/app/api/agent-runs/[id]/report/route.ts`
- `tests/agent-run-report.test.ts`
- `docs/biomni-rebuild/evidence/wave4-20261023/workbuddy-5/`

## 执行与交付

先读仓库 AGENTS、相关已安装 Next 文档及最新 39 号启动令。不得自动下载依赖、字体或运行时；不得操作生产数据库、支付、HPC 或实际模型付费调用。不能覆盖其他执行者改动。15 号台账由主控唯一写入。

回执：owner / task / branch / 完整 base SHA / 独占文件确认 / 依赖；主控登记后执行。每个身份同一时间只写一个任务，上一包审查发现问题先修，不把缺陷修正混入新功能。

交付独立 draft PR、完整 head SHA、文件清单、可复跑命令、逐项结果及未验证项。测试使用已安装工具与私有临时库，数据库 URL 在 import singleton 前设置；保留原库 sentinel。没有浏览器/真实 Linux/真实科学输入就明确未验证。不得把单元测试或 CI 全绿等同科学或生产闭环。

使用独立工作树和绝对临时数据库。Prisma Client 生成目录必须独立，不得改写其他工作树共用的 node_modules 或生成客户端；不能隔离时停止该生成步骤并回报。
报告必须包含 capturedAt 和事件截止游标/版本；读取中仍变化的 run 明确标有限快照，不能拼接不同时间状态声称完成。
