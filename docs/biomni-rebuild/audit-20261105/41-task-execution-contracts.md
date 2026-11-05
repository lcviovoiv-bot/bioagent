# Biomni 还原执行合同：固定源码与原始验收

审查基线：`614f223784f3dc48daa777192fe4237ca8aca1b7`。生成日期：2026-11-05（Asia/Shanghai）。

本文件逐项保留原41项任务合同，不将历史planned、mapping或full标记直接升级为本轮验收。下列步骤是执行方法，当前实现裁决须与独立审读记录配合。未存在的旧入口明确标记，实施时不得照旧路径盲目新增平行实现。

## 通用执行规则

1. 建立固定SHA的独立checkout，记录工作树状态、环境和来源许可。禁止覆盖存在冲突的工作树。
2. 每项先读列出的入口与对应上游实现，追踪调用者和持久化数据；对照现有运行证据确认还需要修改还是只需补验收。
3. 每项在新分支做最小改动，保留负面结果；不得以简化算法输出替代原工具同名结果。
4. 用已安装运行时在私有临时数据库/目录验证；缺包列入依赖申请，不自动安装。
5. 记录输入/源码/环境/输出hash、命令、退出码、原始日志、证据范围；组件单测不能升级为真实端到端验收。
6. 经独立审查后才整合。同一候选提交完成CI、迁移恢复与灰度回滚才申请生产切换。

## 逐任务步骤与源码入口

### T00 保存并整合远端提交与本地改动

依赖：无。责任：主控/集成。

源码/入口：

- `git worktrees`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `原工作树与备份清单`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `git baseline`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- [src/lib/hpc/prod-offhost.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/hpc/prod-offhost.ts)（固定提交存在）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：明确17提交与所有本地修改去向；保存对应源码diff与独立证据。
4. 实现或核验：独立checkout内保留用户工作；保存对应源码diff与独立证据。
5. 实现或核验：不reset/clean；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A12。

### T01 冻结源码与能力差异清单

依赖：T00。责任：工具/来源。

源码/入口：

- [data/biomni-tools/inventory.json](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/data/biomni-tools/inventory.json)（固定提交存在）
- [data/biomni-tools/tool-matrix.json](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/data/biomni-tools/tool-matrix.json)（固定提交存在）
- [services/biomni-worker/SOURCE.lock.json](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/services/biomni-worker/SOURCE.lock.json)（固定提交存在）
- `upstream/biomni`（固定提交存在此目录）
- `upstream/biomni`（固定提交存在此目录）
- [src/lib/agent/biomni/registry.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/biomni/registry.ts)（固定提交存在）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：锁定源码hash和schema集合；保存对应源码diff与独立证据。
4. 实现或核验：分别统计登记/发现/执行/验证；保存对应源码diff与独立证据。
5. 实现或核验：每项关联证据与许可；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A06, A12。

### T02 定义Run与计划版本数据合同

依赖：T00。责任：主控/数据模型。

源码/入口：

- [prisma/schema.prisma](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/prisma/schema.prisma)（固定提交存在）
- [src/lib/agent/runtime/store.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/runtime/store.ts)（固定提交存在）
- [scripts/apply-biomni-schema.py](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/scripts/apply-biomni-schema.py)（固定提交存在）
- [prisma/schema.prisma](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/prisma/schema.prisma)（固定提交存在）
- [src/lib/agent/orchestrator.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/orchestrator.ts)（固定提交存在）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：增量迁移不重置旧数据；保存对应源码diff与独立证据。
4. 实现或核验：输入hash和plan revision关联；保存对应源码diff与独立证据。
5. 实现或核验：唯一计费权威；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A01, A08, A11, A12。

### T03 worker队列与运行恢复

依赖：T02。责任：执行器。

源码/入口：

- [services/biomni-worker/worker.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/services/biomni-worker/worker.ts)（固定提交存在）
- [src/lib/agent/runtime/billing.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/runtime/billing.ts)（固定提交存在）
- [services/biomni-worker/rpc_server.py](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/services/biomni-worker/rpc_server.py)（固定提交存在）
- `new agent worker`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- [src/lib/hpc/execution-ledger.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/hpc/execution-ledger.ts)（固定提交存在）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：lease/heartbeat/reentry；保存对应源码diff与独立证据。
4. 实现或核验：重复消息只建一个run；保存对应源码diff与独立证据。
5. 实现或核验：重启恢复或明确终止；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A01, A08, A11。

### T04 持久事件与真实SSE

依赖：T03。责任：运行事件/前端。

源码/入口：

- [src/app/api/agent-runs/[id]/events/route.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/app/api/agent-runs/[id]/events/route.ts)（固定提交存在）
- [src/lib/agent/runtime-client.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/runtime-client.ts)（固定提交存在）
- [src/components/workbench/ResearchRunPane.tsx](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/components/workbench/ResearchRunPane.tsx)（固定提交存在）
- [src/app/api/chat/stream/route.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/app/api/chat/stream/route.ts)（固定提交存在）
- `new run event store`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：顺序号与关联ID；保存对应源码diff与独立证据。
4. 实现或核验：断线续传去重；保存对应源码diff与独立证据。
5. 实现或核验：无预发执行完成状态；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A08, A13。

### T05 接入A1优先的公开科研循环

依赖：T01, T03。责任：执行器/A1。

源码/入口：

- [services/biomni-worker/rpc_server.py](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/services/biomni-worker/rpc_server.py)（固定提交存在）
- [services/biomni-worker/a1_executor.py](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/services/biomni-worker/a1_executor.py)（固定提交存在）
- [services/biomni-worker/adapter.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/services/biomni-worker/adapter.ts)（固定提交存在）
- [src/lib/agent/engine.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/engine.ts)（固定提交存在）
- `new Python worker`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- [src/lib/agent/engine.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/engine.ts)（固定提交存在）
- `biomni/agent/__init__.py`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：README/tutorial公开能力兼容；保存对应源码diff与独立证据。
4. 实现或核验：真实工具观测驱动下一步；保存对应源码diff与独立证据。
5. 实现或核验：超过3次工具往返样例；保存对应源码diff与独立证据。
6. 实现或核验：预算停止不假报成功；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A02, A05, A10。

### T06 资源提示词检索与上下文

依赖：T01, T05。责任：Agent/检索。

源码/入口：

- [src/lib/agent/biomni/resource-retriever.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/biomni/resource-retriever.ts)（固定提交存在）
- [src/lib/agent/engine.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/engine.ts)（固定提交存在）
- `data/biomni-retrieval`（固定提交存在此目录）
- `biomni/model/retriever.py`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- [src/lib/agent/retrieval-index.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/retrieval-index.ts)（固定提交存在）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：工具/数据/软件/know-how分源；保存对应源码diff与独立证据。
4. 实现或核验：结果记录来源和选择；保存对应源码diff与独立证据。
5. 实现或核验：规则仅作入口建议；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A02, A06。

### T07 模型路由与可选ReAct引擎适配

依赖：T05。责任：Agent/模型。

源码/入口：

- [src/lib/agent/biomni/model-route.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/biomni/model-route.ts)（固定提交存在）
- [tests/model-route.test.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/tests/model-route.test.ts)（固定提交存在）
- `biomni/llm.py`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `new engine adapter`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：provider能力与显式fallback；保存对应源码diff与独立证据。
4. 实现或核验：真实usage记录；保存对应源码diff与独立证据。
5. 实现或核验：A1核心协议能力不退化；保存对应源码diff与独立证据。
6. 实现或核验：ReAct进程策略不破坏会话namespace；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A02, A06, A11。

### T08 隔离Python持久会话

依赖：T03。责任：执行器/隔离。

源码/入口：

- `services/biomni-worker`（固定提交存在此目录）
- `新隔离执行服务与会话存储`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `new sandbox service`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：同会话变量跨块；保存对应源码diff与独立证据。
4. 实现或核验：跨用户/项目隔离；保存对应源码diff与独立证据。
5. 实现或核验：挂载/网络/资源策略服务端执行；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A05, A10。

### T09 R/Bash与超时取消观测

依赖：T08。责任：执行器/三语言。

源码/入口：

- [src/lib/agent/exec-observation.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/exec-observation.ts)（固定提交存在）
- `新隔离R/Bash/Python适配器`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `new executor adapters`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：R/Bash文件共享且状态语义清晰；保存对应源码diff与独立证据。
4. 实现或核验：stdout/stderr/plot/exitcode；保存对应源码diff与独立证据。
5. 实现或核验：取消清理进程树；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A05, A10。

### T10 工具schema与signature桥接

依赖：T01, T08。责任：工具桥接。

源码/入口：

- [src/lib/agent/biomni/registry.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/biomni/registry.ts)（固定提交存在）
- [pipelines/tianhe/biomni_invoke.py](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/pipelines/tianhe/biomni_invoke.py)（固定提交存在）
- [data/biomni-tools/inventory.json](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/data/biomni-tools/inventory.json)（固定提交存在）
- [src/lib/agent/biomni/registry.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/biomni/registry.ts)（固定提交存在）
- [pipelines/tianhe/biomni_invoke.py](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/pipelines/tianhe/biomni_invoke.py)（固定提交存在）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：按signature绑定参数；保存对应源码diff与独立证据。
4. 实现或核验：无差别data_lake注入被消除；保存对应源码diff与独立证据。
5. 实现或核验：native与Python差异验证；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A06, A10。

### T11 数据湖版本路径与许可策略

依赖：T01。责任：资源/数据湖。

源码/入口：

- [data/biomni-data-lake/manifest.json](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/data/biomni-data-lake/manifest.json)（固定提交存在）
- [src/lib/agent/biomni/data-lake-manifest.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/biomni/data-lake-manifest.ts)（固定提交存在）
- [src/lib/agent/biomni/data-lake.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/biomni/data-lake.ts)（固定提交存在）
- [src/lib/agent/biomni/data-lake.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/biomni/data-lake.ts)（固定提交存在）
- `new resource manifest`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：hash版本/路径映射；保存对应源码diff与独立证据。
4. 实现或核验：缓存/离线/配额；保存对应源码diff与独立证据。
5. 实现或核验：缺数据或权限明确blocked；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A06, A17。

### T12 数据库协议与领域知识

依赖：T06, T10, T11。责任：工具/领域协议。

源码/入口：

- [src/lib/agent/biomni/db-protocol.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/biomni/db-protocol.ts)（固定提交存在）
- `upstream/biomni/biomni/tool/schema_db`（固定提交存在此目录）
- `领域知识索引`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `biomni/tool/schema_db`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `biomni/know_how`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `existing RAG`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：schema和公开协议来源可追溯；保存对应源码diff与独立证据。
4. 实现或核验：逐领域成功/失败样例；保存对应源码diff与独立证据。
5. 实现或核验：不反序列化不可信pkl；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A06。

### T13 MCP与候选工具生成流水线

依赖：T10。责任：工具/MCP。

源码/入口：

- [src/lib/agent/biomni/mcp-pipeline.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/biomni/mcp-pipeline.ts)（固定提交存在）
- `新MCP消费/暴露适配器`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `new MCP adapter`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `new candidate tool pipeline`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：双向工具白名单；保存对应源码diff与独立证据。
4. 实现或核验：调用账本和错误传播；保存对应源码diff与独立证据。
5. 实现或核验：生成代码经审核验证后才注册；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A06, A10。

### T14 科学计划合同与检查

依赖：T02, T05。责任：科学计划。

源码/入口：

- [src/lib/agent/scientific-design.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/scientific-design.ts)（固定提交存在）
- [src/lib/agent/runtime/preflight.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/runtime/preflight.ts)（固定提交存在）
- [src/app/api/agent-runs/[id]/plans/[revision]/approve/route.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/app/api/agent-runs/[id]/plans/[revision]/approve/route.ts)（固定提交存在）
- [src/lib/agent/plan-steps.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/plan-steps.ts)（固定提交存在）
- [src/lib/agent/orchestrator.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/orchestrator.ts)（固定提交存在）
- `new plan schema`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：配对/重复单位/满秩检查；保存对应源码diff与独立证据。
4. 实现或核验：预期输出和统计阈值可审查；保存对应源码diff与独立证据。
5. 实现或核验：不要求显著结果或PCA分离；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A03, A01。

### T15 绑定批准版本与资源预算

依赖：T14。责任：主控/审批账务。

源码/入口：

- `src/app/api/plans`（固定提交存在此目录）
- `src/app/api/agent-runs`（固定提交存在此目录）
- [src/lib/agent/runtime/billing.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/runtime/billing.ts)（固定提交存在）
- [src/lib/billing/plan-confirm-freeze.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/billing/plan-confirm-freeze.ts)（固定提交存在）
- `src/app/api/plans`（固定提交存在此目录）
- [src/lib/hpc/jobs.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/hpc/jobs.ts)（固定提交存在）
- [src/lib/billing/plan-confirm-freeze.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/billing/plan-confirm-freeze.ts)（固定提交存在）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：旧版本批准失效；保存对应源码diff与独立证据。
4. 实现或核验：冻结失败不Submit；保存对应源码diff与独立证据。
5. 实现或核验：重复批准幂等；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A01, A11。

### T16 Artifact manifest和权限下载

依赖：T02, T09。责任：产物/交付。

源码/入口：

- [src/lib/agent/runtime/artifact-storage.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/runtime/artifact-storage.ts)（固定提交存在）
- [src/lib/agent/runtime/artifact.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/runtime/artifact.ts)（固定提交存在）
- `src/app/api/agent-runs/[id]/artifacts`（固定提交存在此目录）
- `new artifact store`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `src/app/api/jobs`（固定提交存在此目录）
- `existing object store`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：hash/mime/bytes/来源齐全；保存对应源码diff与独立证据。
4. 实现或核验：单文件/批量下载权限；保存对应源码diff与独立证据。
5. 实现或核验：报告引用稳定artifact ID；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A09, A10。

### T17 冻结Airway输入与科学验收

依赖：T11, T14。责任：科学验收/数据。

源码/入口：

- [src/lib/agent/airway-freeze.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/airway-freeze.ts)（固定提交存在）
- `合法counts/metadata与R环境锁`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `test fixtures`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `03_证据数据/第49轮_DE分析实证`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：确认合法原始输入可得；保存对应源码diff与独立证据。
4. 实现或核验：锁定包/设计/阈值/容差；保存对应源码diff与独立证据。
5. 实现或核验：缺输入blocked不造数据；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A04, A03。

### T18 首个真实科研纵向闭环

依赖：T04, T05, T09, T10, T15, T16, T17。责任：主控待办（Hermes退出活动派工）。

源码/入口：

- [tests/verified-execution.e2e.test.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/tests/verified-execution.e2e.test.ts)（固定提交存在）
- [src/lib/agent/biomni/e2e-closure.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/biomni/e2e-closure.ts)（固定提交存在）
- `真实科学重放证据`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `isolated validation environment`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：上传审核执行核查下载全程；保存对应源码diff与独立证据。
4. 实现或核验：独立重算关键统计；保存对应源码diff与独立证据。
5. 实现或核验：失败/取消/修订均有证据；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A02, A04, A09, A11。

### T19 preflight与提交bundle合同

依赖：T01, T15。责任：资源/HPC。

源码/入口：

- [src/lib/references/nextflow/preflight.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/references/nextflow/preflight.ts)（固定提交存在）
- [src/lib/references/nextflow/submit-bundle.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/references/nextflow/submit-bundle.ts)（固定提交存在）
- [src/lib/agent/runtime/preflight.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/runtime/preflight.ts)（固定提交存在）
- `new nextflow contract adapter`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `pipelines/tianhe`（固定提交存在此目录）
- `src/lib/hpc`（固定提交存在此目录）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：preflight与submit同hash；保存对应源码diff与独立证据。
4. 实现或核验：白名单和平台保留配置分离；保存对应源码diff与独立证据。
5. 实现或核验：词法兼容误拒可诊断；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A07, A01。

### T20 Nextflow compose与nf-core组件

依赖：T19。责任：资源/Nextflow。

源码/入口：

- [src/lib/references/nextflow/nf-core.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/references/nextflow/nf-core.ts)（固定提交存在）
- `nf-core索引与compose adapter`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `new compose adapter`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `new nf-core index`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：八类检查保留；保存对应源码diff与独立证据。
4. 实现或核验：组件commit/container锁定；保存对应源码diff与独立证据。
5. 实现或核验：关键词检索与LLM选择分开；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A07。

### T21 HPC工具与任务生命周期

依赖：T19, T20。责任：资源/HPC回调。

源码/入口：

- [src/lib/hpc/lifecycle-contract.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/hpc/lifecycle-contract.ts)（固定提交存在）
- [src/lib/hpc/tianhe.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/hpc/tianhe.ts)（固定提交存在）
- [src/lib/hpc/status-poller.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/hpc/status-poller.ts)（固定提交存在）
- [src/lib/hpc/adapter.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/hpc/adapter.ts)（固定提交存在）
- [src/lib/hpc/tianhe.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/hpc/tianhe.ts)（固定提交存在）
- [src/lib/hpc/status-poller.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/hpc/status-poller.ts)（固定提交存在）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：run/status/logs/cancel/resume/resubmit；保存对应源码diff与独立证据。
4. 实现或核验：回调去重鉴权与轮询补偿；保存对应源码diff与独立证据。
5. 实现或核验：GPU不可用不能伪成功；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A07, A11。

### T22 真实HPC成败与续跑验收

依赖：T21。责任：HPC验证。

源码/入口：

- `隔离HPC smoke项目`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `调度任务证据目录`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `isolated HPC validation project`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：成功exit0与产物回收；保存对应源码diff与独立证据。
4. 实现或核验：失败/cancel/resume证据；保存对应源码diff与独立证据。
5. 实现或核验：预算授权后才用真实资源；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A07, A10, A11。

### T23 项目会话文件与视觉交互还原

依赖：T04, T15, T16。责任：工作台/视觉。

源码/入口：

- `src/components/workbench`（固定提交存在此目录）
- `src/app/workbench`（固定提交存在此目录）
- [src/lib/agent/biomni/visual-contract.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/biomni/visual-contract.ts)（固定提交存在）
- [src/components/workbench/biomni/BiomniWorkbench.tsx](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/components/workbench/biomni/BiomniWorkbench.tsx)（固定提交存在）
- [src/components/workbench/biomni/NewTaskView.tsx](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/components/workbench/biomni/NewTaskView.tsx)（固定提交存在）
- [src/app/workbench/t/[id]/page.tsx](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/app/workbench/t/[id]/page.tsx)（固定提交存在）
- `src/components/workbench`（固定提交存在此目录）
- `src/app`（固定提交存在此目录）
- `第50轮CSS/token/组件计算样式`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：跨会话不串数据；保存对应源码diff与独立证据。
4. 实现或核验：计划审核/澄清/修订；保存对应源码diff与独立证据。
5. 实现或核验：真实日志代码图件预览；保存对应源码diff与独立证据。
6. 实现或核验：原HSL与间距/按钮/字体fallback/响应式；保存对应源码diff与独立证据。
7. 实现或核验：同视口真实状态截图对照；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A08, A09, A13。

### T24 作业DAG机器与额度界面

依赖：T21, T23。责任：工作台/DAG。

源码/入口：

- [src/lib/workbench/dag-machine.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/workbench/dag-machine.ts)（固定提交存在）
- [src/components/workbench/JobsPane.tsx](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/components/workbench/JobsPane.tsx)（固定提交存在）
- [src/components/workbench/JobsPane.tsx](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/components/workbench/JobsPane.tsx)（固定提交存在）
- `new resource UI`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：DAG/trace/report可追溯；保存对应源码diff与独立证据。
4. 实现或核验：GPU能力来源真实；保存对应源码diff与独立证据。
5. 实现或核验：未支持功能明确不可用；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A07, A09, A13。

### T25 报告与离线复现包

依赖：T16, T18。责任：交付/复现。

源码/入口：

- [src/lib/pipelines/repro-package.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/pipelines/repro-package.ts)（固定提交存在）
- `报告渲染与真实replay runner`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `new report renderer`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `existing plotting/reporting`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：数值从表重算；保存对应源码diff与独立证据。
4. 实现或核验：脚本环境输入输出manifest完整；保存对应源码diff与独立证据。
5. 实现或核验：实际replay后才标可复现；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A09, A04。

### T26 计费限额与补偿收口

依赖：T15, T21。责任：平台/账务。

源码/入口：

- [src/lib/agent/runtime/billing.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/agent/runtime/billing.ts)（固定提交存在）
- [src/lib/billing/billing-conservation.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/billing/billing-conservation.ts)（固定提交存在）
- [src/lib/billing/wallet.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/billing/wallet.ts)（固定提交存在）
- `control`（固定提交存在此目录）
- `src/lib/billing`（固定提交存在此目录）
- `control`（固定提交存在此目录）
- [prisma/schema.prisma](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/prisma/schema.prisma)（固定提交存在）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：唯一权威；保存对应源码diff与独立证据。
4. 实现或核验：重复/取消/超时账本守恒；保存对应源码diff与独立证据。
5. 实现或核验：资源上限在调度前生效；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A01, A11, A15。

### T27 组织权限共享与运维审计

依赖：T23, T26。责任：平台/审计。

源码/入口：

- [src/lib/organizations/org-audit.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/organizations/org-audit.ts)（固定提交存在）
- `现有auth/ACL/导出/ops审计`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `existing auth`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `new run authorization`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `new metrics`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：跨组织/用户隔离；保存对应源码diff与独立证据。
4. 实现或核验：敏感日志脱敏；保存对应源码diff与独立证据。
5. 实现或核验：管理/共享/导出权限明确；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A10, A14。

### T28 全面工具验证与独立科研评测

依赖：T12, T13, T18, T22, T25。责任：独立验证/科学。

源码/入口：

- `逐工具验证矩阵`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `项目本地research.md与held-out评测目录`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `tests`（固定提交存在此目录）
- `isolated evaluation ledger`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：全量能力清单逐项决策；保存对应源码diff与独立证据。
4. 实现或核验：开发与held-out数据隔离；保存对应源码diff与独立证据。
5. 实现或核验：保存失败和成本；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A02, A03, A04, A06, A07, A12。

### T29 迁移回滚与灰度验收

依赖：T24, T25, T26, T27, T28, T38。责任：主控/发布。

源码/入口：

- `迁移/恢复runbook`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `feature flags`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `部署验收记录`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `migrations`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `feature flags`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `deployment runbook`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：备份恢复验证；保存对应源码diff与独立证据。
4. 实现或核验：旧run固定旧engine；保存对应源码diff与独立证据。
5. 实现或核验：另有生产授权后方切换；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A12, A14, A15, A16, A17。

### T30 冻结第51轮管理API与证据合同

依赖：T01。责任：主控：后台UI/API/主题。

源码/入口：

- `src/app/admin/`（固定提交存在此目录）
- `src/components/admin/`（固定提交存在此目录）
- [src/lib/ops/biomni/console-data.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/ops/biomni/console-data.ts)（固定提交存在）
- [src/app/api/ops/biomni/console/route.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/app/api/ops/biomni/console/route.ts)（固定提交存在）
- [tests/bioagent-admin-console.test.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/tests/bioagent-admin-console.test.ts)（固定提交存在）
- `r51-evidence-summary.json`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `src/app/api/ops`（固定提交存在此目录）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：区分GET405/POST未验证；保存对应源码diff与独立证据。
4. 实现或核验：28入口逐项对应合同；保存对应源码diff与独立证据。
5. 实现或核验：84能力/27 flags按原始快照核对；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A14, A16。

### T31 组织成员与平台管理员RBAC

依赖：T02, T30。责任：平台/RBAC。

源码/入口：

- [src/lib/organizations/rbac-contract.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/organizations/rbac-contract.ts)（固定提交存在）
- [src/lib/auth.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/auth.ts)（固定提交存在）
- `src/lib/organizations`（固定提交存在此目录）
- `src/app/api/ops`（固定提交存在此目录）
- [src/lib/auth.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/auth.ts)（固定提交存在）
- [prisma/schema.prisma](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/prisma/schema.prisma)（固定提交存在）
- `src/app/api/ops`（固定提交存在此目录）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：member/org-admin/platform-admin分层；保存对应源码diff与独立证据。
4. 实现或核验：跨组织ID/文件/机器校验；保存对应源码diff与独立证据。
5. 实现或核验：权限撤销与审计；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A14, A10。

### T32 套餐周期额度与机器资源授权

依赖：T26, T31。责任：平台/额度。

源码/入口：

- [src/lib/organizations/usage.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/organizations/usage.ts)（固定提交存在）
- [src/lib/ops/biomni/entitlements.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/ops/biomni/entitlements.ts)（固定提交存在）
- `原钱包/Go control`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `src/lib/billing`（固定提交存在此目录）
- `control`（固定提交存在此目录）
- `new entitlement service`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：按套餐timezone重置；保存对应源码diff与独立证据。
4. 实现或核验：原子预留/幂等/空余额；保存对应源码diff与独立证据。
5. 实现或核验：取消退款与资源上限；保存对应源码diff与独立证据。
6. 实现或核验：不硬编码75额度；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A15, A11。

### T33 Biomni管理后台28入口与视觉体系

依赖：T23, T30, T31。责任：平台/管理UI。

源码/入口：

- `src/app/ops/biomni/page.tsx`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `src/components/ops/ops-shell.tsx`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `src/app/api/ops/biomni`（固定提交存在此目录）
- `src/app/ops`（固定提交存在此目录）
- `src/components/ops/ops-shell.tsx`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：28入口逐项差异清单；保存对应源码diff与独立证据。
4. 实现或核验：真实数据/筛选/错误无权限状态；保存对应源码diff与独立证据。
5. 实现或核验：第50轮token截图对照；保存对应源码diff与独立证据。
6. 实现或核验：保留发票对账反馈审批；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A13, A16。

### T34 真实运行模型工具与队列指标

依赖：T04, T21, T33。责任：平台/遥测。

源码/入口：

- [src/app/api/ops/biomni/overview/route.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/app/api/ops/biomni/overview/route.ts)（固定提交存在）
- [src/app/api/ops/biomni/activity/route.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/app/api/ops/biomni/activity/route.ts)（固定提交存在）
- `真实RunEvent/ToolInvocation/usage聚合`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `src/lib/ops`（固定提交存在此目录）
- `new telemetry queries`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `src/app/ops`（固定提交存在此目录）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：指标来源窗口与口径可追踪；保存对应源码diff与独立证据。
4. 实现或核验：tool calls/compactions/queue/evaluations；保存对应源码diff与独立证据。
5. 实现或核验：prompt debug脱敏；保存对应源码diff与独立证据。
6. 实现或核验：无静态假数据；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A16, A11。

### T35 能力技能模型与产品开关发布治理

依赖：T06, T31, T33。责任：平台/配置发布。

源码/入口：

- [src/app/api/ops/biomni/config/route.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/app/api/ops/biomni/config/route.ts)（固定提交存在）
- `版本化配置/skills/capabilities/flags`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `实际模型出口`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `src/lib/agent`（固定提交存在此目录）
- `new configuration/version store`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `src/app/ops`（固定提交存在此目录）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：84能力映射可运行状态；保存对应源码diff与独立证据。
4. 实现或核验：global/org/user effective flags；保存对应源码diff与独立证据。
5. 实现或核验：模型区域与fallback硬约束；保存对应源码diff与独立证据。
6. 实现或核验：发布审批与回滚；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A16, A06, A15。

### T36 10类参考库注册与元数据治理

依赖：T11, T30。责任：资源/参考库。

源码/入口：

- [src/lib/references/registry.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/references/registry.ts)（固定提交存在）
- [src/lib/references/reference-governance.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/references/reference-governance.ts)（固定提交存在）
- [pipelines/tianhe/reference.py](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/pipelines/tianhe/reference.py)（固定提交存在）
- [pipelines/tianhe/reference.py](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/pipelines/tianhe/reference.py)（固定提交存在）
- `07_参考库资源规划.json`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `new reference registry`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：10类partial清单分别登记；保存对应源码diff与独立证据。
4. 实现或核验：source/version/hash/index/assembly/tool兼容；保存对应源码diff与独立证据。
5. 实现或核验：缺元数据不可标available；保存对应源码diff与独立证据。
6. 实现或核验：不覆盖既有未提交resolver；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A17。

### T37 参考库只读挂载与资源preflight

依赖：T19, T36。责任：资源/挂载。

源码/入口：

- [src/lib/references/mount-preflight.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/references/mount-preflight.ts)（固定提交存在）
- [src/lib/references/registry.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/src/lib/references/registry.ts)（固定提交存在）
- `实际sandbox/HPC挂载适配器`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `src/lib/hpc`（固定提交存在此目录）
- [pipelines/tianhe/reference.py](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/pipelines/tianhe/reference.py)（固定提交存在）
- `new sandbox mount adapter`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：resource_id/version/hash绑定run；保存对应源码diff与独立证据。
4. 实现或核验：宿主路径与容器alias分离；保存对应源码diff与独立证据。
5. 实现或核验：错assembly/index/hash/缺库阻断；保存对应源码diff与独立证据。
6. 实现或核验：GPU权重真实运行后上线；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A17, A10, A07。

### T38 后台计费权限参考库端到端验收

依赖：T32, T33, T34, T35, T37。责任：独立验证/后台。

源码/入口：

- `隔离组织/管理员/资源验收环境`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- `后台浏览器与真实账本证据`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）
- [tests/bioagent-admin-console.test.ts](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/tests/bioagent-admin-console.test.ts)（固定提交存在）
- [scripts/check-admin-console-isolation.py](https://github.com/lcviovoiv-bot/BioGenius/blob/614f223784f3dc48daa777192fe4237ca8aca1b7/scripts/check-admin-console-isolation.py)（固定提交存在）
- `isolated admin/resource validation environment`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）

实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：A14-A17完整验证；保存对应源码diff与独立证据。
4. 实现或核验：管理变更影响真实run和账本；保存对应源码diff与独立证据。
5. 实现或核验：后台页面不能200即完成；保存对应源码diff与独立证据。
6. 实现或核验：保留负例和回滚证据；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：A14, A15, A16, A17。

### N01 Target Atlas 疾病靶点发现应用

依赖：无。责任：待分配。

源码/入口：


实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：疾病/靶点目录和数据来源许可；保存对应源码diff与独立证据。
4. 实现或核验：评分权重与结构化引用可追溯；保存对应源码diff与独立证据。
5. 实现或核验：证据缺口与不确定性展示；保存对应源码diff与独立证据。
6. 实现或核验：权限与真实数据端到端验收；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：。

### N02 MJFF T2T Parkinson's Atlas 靶点优先排序应用

依赖：无。责任：待分配。

源码/入口：


实施顺序：

1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。
2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。
3. 实现或核验：独立产品与数据来源授权核实；保存对应源码diff与独立证据。
4. 实现或核验：排序评分定义与复现；保存对应源码diff与独立证据。
5. 实现或核验：结构化证据与权限；保存对应源码diff与独立证据。
6. 实现或核验：真实数据端到端验收；保存对应源码diff与独立证据。

退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：。
