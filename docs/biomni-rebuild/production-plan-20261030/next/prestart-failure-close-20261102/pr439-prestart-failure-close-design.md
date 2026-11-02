# 已领取任务在执行前失败：可信关闭证明候选

状态：设计与合成验收规格，未实现生产 producer，不授权退款；基线 PR439 head 102b9a115ff62a7fc7fcca795f6c523029404783 仅限主控已逐 blob 核验的目标 test/adapter 和先前核验的共同文件，其余依赖仍未知。当前场景保留冻结，严禁将 wallet frozen=802 改为0来让测试通过。

## 观察与三个独立问题

本地合成测试中 `input_staging_adapter_unavailable` 在当前 worker 调用 executeAdapter 之前抛出；run.status=failed、billingSettledAt=null，bill.status=running、actualFen=0、wallet.frozenFen=802，close evidence/intent 不存在，pending reason=close_evidence_missing。receipt status=reserved，consumedAt 非空只是 lease 预留/领取语义；run provenance=pristine、grant 查询为空。`received.length===0` 仅证明该测试 HTTP 接收器本次未收到请求，不证明所有历史入口或请求不存在。不能把这些观察单独当成退款证明。原始诊断及测试SHA见 D:\BioGenius-A1\pr439-refund-diagnostic\run.json。

1. 授权前阻断：要证明的是所有可发起者和可重放令牌在围栏之后永久不可用，同时证明此前没有已提交或在途 side effect，而不是仅证明本次代码在 fetch 前失败。
2. 已可能启动/在途：任何历史 dispatch、执行 outcome unknown、模型 reserve/send 或可继续发送的旧进程未消除，必须保持冻结和 unknown；取消/本地停止/receipt TTL/本地空队列不是已排空证明。
3. receipt 已预留或 consumedAt 非空：模型 registration receipt 不能仅凭本地 status、租约超时或字段名视为撤销或使用完成。必须由其可信 issuer/consumer 使这份 receipt 永久不可被任何当前及旧部署消费，并确认是否已有后续已授权执行；跨数据源发生故障时仍unknown。仅已撤销receipt也不能证明之前未执行。

## 生产可行性必须先有的不可绕过合同

- 独立可信控制面出具与 run/revision/user/project、不可变 funding origin和epoch、批准内容摘要、输入摘要、模型策略/receipt ID、所有 holder/dispatch/epoch、daemon/deployment identity 精确绑定的证明。查询及签发者必须由部署配置认证，不接受worker JSON、布尔回调、单次状态查询或自称可退款作为证明。若无法证明全量旧发行入口已禁用、未完成入队/异步操作已解决，不签 no-effect 证明。
- 先建立单调关闭围栏，阻止新的注册、receipt消费、grant签发/claim、Docker create/start和模型发送；数据库锁、旧进程token、broker已reserve却未发送、网络分区、租约/超时与重启/备份恢复必须纳入。若跨系统无法同一事务线性化，采用由最终发送端强制、可验证的权威epoch/一次性 fencing 协议；不能以“检查后再发”伪称原子。已准入操作需独立终结/对账；不可撤回的不明结果继续unknown。
- 在满足外部不可执行证明后，于持锁事务再次验证与资金决策相关的所有run/job/bill/wallet/receipt/grant、execution provenance、账本reserve/settle/unknown及证明版本，绑定完整revision集合、证据摘要、余额来源和精确费用。若证明缺失、过期、歧义、撤销竞态或任一步不可验证，原子回滚、不生成可结算close evidence，保持冻结。
- 新失败类 evidence 必须有独立版本/原因，不能滥用 `never_started_cancel`（它要求 queued、attempt=0、未领取、无 receipt 且现仅 test funding scope）。证据不可变、防重放并与 close intent/terminal 状态绑定；wallet实际入账和审计 ledger 使用现存经过验证的原子 close guard 与幂等 CAS，需 Node model authority/funding owner共同审查。不能由手填实际费用0 或更改测试期望绕过。
- 本地冻结/远端资金分别验证最初权威与outbox。涉及真实生产历史单据、旧服务、provider、daemon的重启/恢复和资金结算没有证据前，不放行。用户模型成本仍由平台承担，不能新增模型费扣款。

## 最小测试合同（合成，不能代替真实隔离）

在独立临时 SQLite/无生产密钥中，通过实际生产 API 或明确标注的合同模型，必须覆盖：

A. no-claim + pristine + 无receipt但历史入口/权威epoch/总dispatch完整证明缺失 -> 无close evidence/intent、账户冻结不变；不同旧入口/孤儿请求/未注册资金权威、状态读取失败也一样。
B. receipt reserved、consumed、过期后可重领、撤权失败或状态未知 -> 不能释放；即便同一测试记录没有 RPC，不能由此推断全局没有副作用。
C. pending/claimed grant、早已发送/储备provider请求、接收丢回包、无法证明未启动、执行未知/cleanup unknown -> 不生成 no-effect close evidence，冻结保留，不能重试。
D. 有完整外部权威关闭与历史排空证明的正向样例：并发 receipt reserve/dispatch claim/create/send 和 close，证明不能同时成功；恢复/重启/旧备份不能恢复旧epoch；单一冻结记录和同一账单至多一个结算账本条目，重复close不重复退款。无真实生产端的强制围栏前，该正向只能为模拟合同，不能作为生产已具备该能力的证据。
E. 多轮故障注入：receipt/epoch/证明错绑定、过期、重放、receipt异步丢回执、DB提交前后kill、外部控制接口超时、费用和预算变更、wallet/其他未决run资金冲突，全部要么得到可验证的幂等成功，要么继续冻结；不能出现无证据退款或部分账务提交。
F. 原有集成测试继续断言 no RPC/staging guard；其目前 `frozenFen===0` 断言不得通过伪造生产证明或删改而标绿。待真实producer接入完整正向证明后，再新增或更新适配的测试，并额外保留 receipt reserved/unknown 资金不释放的负向测试。

## 依赖与责任

Node 控制面/模型 receipt authority、funding epoch和执行 grant/fence 的拥有方必须提供具体协议、表/事务、撤销端及上线顺序；本工作仅在独立 TS outcome/adapter 快照进行，不更改其状态机、guardian、CI或真实支付。当前可交付的是根因、拒绝无证据退款的规格与测试计划；完整正向producer因缺权威合同不能安全实现，原 CI 失败仍在。独立审查和实际提供者/主机验收不可用合成fixture替代。

围栏持久性：若后续证明校验、evidence/intent写入或钱包结算事务失败，必须回滚尚未完成的证据和资金动作；此前已成功提交的单调关闭围栏必须保留，不得随退款事务失败而撤销或重新允许执行。若围栏事务是否提交无法确认，按unknown处理且不得释放资金。
