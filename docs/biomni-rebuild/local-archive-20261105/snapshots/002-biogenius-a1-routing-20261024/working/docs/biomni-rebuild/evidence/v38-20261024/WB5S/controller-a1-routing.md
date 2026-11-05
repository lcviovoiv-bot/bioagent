# 主控：科研对话统一官方 A1 路由

代码基线：main 26d1bb2867df6ea1176a739fbc8faf56e6e74045 的业务源码（隔离 worktree 从已核验组合 tree 建立，保留规划文档在远端）。

- routed 工具生成 owned A1 proposal，并通过内部 onProposal 形成真实可见卡片；去除会选择本地执行器的 biomniTool/biomniArgs，改为已批准的 requested tool 上下文。
- 对话所有 draftPlan 分支与论文首次 INSERT 使用相同 A1 创建函数，保留 project/thread、当前输入事实、动态澄清答案及研究主题。继续不会只把“继续”送给 A1。
- 删除对话中旧 biogeniusPlan 网关计划调用和虚构 demo 输入回退。普通只读查询/澄清不创建运行、不冻结、不调度；原生只读工具保留。
- 任务卡明确批准转入已有鉴权 create AgentRun → approve revision → 原账务 → worker → A1 RPC。没有聊天自动批准。稳定 plan 级幂等键防止重试创建新执行；原始 hash、run hash、revision hash 一致才可批准。
- 输入 hash 纳入 sampleCount，阻止同金额/批准上限内换计费输入。非法 JSON/null/array 在任何写入前拒绝；demo/rebind 不能覆盖锁定输入。未配置 A1 在冻结前 503，不回退旧调度。
- 旧聊天无 conversation FK 的计划按 owner 范围分页核查原始卡片，扫描达到上限保守要求 A1 复核；20 条引用后第21条 plan card 的反例已覆盖。已有运行记录不静默改写。

本地验证：110 tests passed / 0 failed / 0 skipped；包括真实 HTTP route → 原账务/worker → loopback A1 RPC 拒绝 fixture，随后失败并释放冻结。RPC fixture 明确不是实际 A1/真实科研结果。tsc 与生产 webpack build 结果随主控最终检查记录；CI 结构 strict 30 项 pending0，不等于真实 CI。

仍未验收：实际 Linux A1、工具预算、进程树、真实上传文件送达隔离 A1 的 staging/mount 与 hash 复核、真实科学数据结果、生产部署。当前改变的是统一批准与执行路由，不是把 fixture 标成真实执行。既有 A1 源码锁/隔离/参考库拒绝门禁均保留，未启用任何 false 能力声明；后续 WB1S/WB5S 继续处理这些实际执行条件。

为避免重复，主控已完成本包 engine/registry/批准桥接子任务；WorkBuddy-5 后续只做批准输入 staging 与受控 worker 接线，须使用主控发布的新 base 和修订文件锁。未启动付费模型、真实 SSH/HPC 或生产库。
