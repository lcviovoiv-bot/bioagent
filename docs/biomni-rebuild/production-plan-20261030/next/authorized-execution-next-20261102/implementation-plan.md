# 下一批：真实 Python v2 在线授权与 guardian effect fence（待独立审查）

状态：只读设计；不修改当前冻结26文件，不切换生产，不运行付费请求，不改凭据或ACL。候选目标是让一个真实批准的任务经过Node在线claim、独立guardian和真实受限执行器完成计算；404只是旧服务兼容保护，不是下一批终态。

## 已读取的实际来源与局限

- Node候选 `D:/BioAgent-grant-authority-20261102`：`a1-grant-service.ts`、dispatch authority、worker/adapter，当前claim只返回action/state/leaseUntil，不能直接满足Python完整claim绑定契约。
- guardian已有源 `D:/BioGenius-A1/verify-guardian-20261102-sha705d972a`，snapshot manifest SHA256 `705d972ac694fab2973d50f06e2a7eb545e0c4256e2029e898c5659ddb2d6e27`，122文件；这是已验证本地冻结快照，尚未把它每个文件等同于PR437 head。实现前应由集成者核对PR437 `f73a15fd7693d48b4612104fcf96a9c8655fc3e6` tree，取准确overlay再建新的独立候选。
- `a1_guardian_ipc.py` SHA256 `4dab0fbb0d41987e2c596c1f8891ee7120672c67f91f505ff51eb99c4abd4736` 与 `D:/BioAgent-linux-ipc-probe-20261102/code` 相同。它提供SO_PEERCRED、独立UID、限长frame、deadline；同步dispatcher不受该transport deadline抢占。该probe明确productionAcceptance=false，只证明跨UID IPC，未证明effect fence。
- `EffectGuardian.execute`持久admitted后在SQLite事务外调用handler；`stop`只durable deny新操作，active未知，明确drained=unknown。`GuardianDockerSender`在create/start前的authority callback，以及`GuardianModelSender`在provider调用前的live_authorizer，均承认检查与副作用之间存在间隙。
- `a1_guardian_docker_engine.py`只有Windows固定print的FixtureDockerEngine，不能重命名成production engine。现cgroup runner的`_attach_gate`/`sandbox_backend._place_then_release`是本地进程放行点，但没有Node实时授权，且不是Docker guardian最终发送边界。

## 最小完整批次及文件所有权

应在一个新的独立整合候选分三块实现，最后统一审查；当前冻结发布批次不夹带这些改动。

1. **Node authority owner（主代理）**：`src/lib/agent/runtime/a1-grant-service.ts`、`a1-grant-authority.ts`、新增`a1-effect-admission.ts`及对应internal effect-admit/fence-report routes、显式SQL/Prisma schema和route tests。负责同run锁最小bootstrap projection、每effect admission记录、cancel pending/fence状态语义；不写Python。
2. **Python RPC/client owner**：`services/biomni-worker/rpc_server.py`、新增`a1_node_grant_client.py`、`a1_authorized_dispatch.py`、相关RPC/client测试。负责v2 strict headers/body、canonical digest、真实Node HTTP client、bootstrap、replay/reconcile、lease通信；不重写guardian ledger或生产engine。
3. **Guardian/effect owner**：已有`a1_effect_guardian.py`、`a1_guardian_host.py`、`a1_guardian_service.py`、`a1_guardian_docker_sender.py`、`a1_guardian_model_sender.py`、`a1_guardian_sender_router.py`、`a1_docker_watchdog.py`；新增`a1_guardian_launcher.py`、`a1_guardian_effect_fence.py`、真正生产限定engine（与FixtureDockerEngine分文件）。必要改`a1_docker_session.py`/控制器注入，保证worker/controller不持Docker/provider直连能力。负责独立监管、持久deny、真正effect入口序列化、真实cleanup/usage观察。`a1_guardian_ipc.py`原则复用，若改协议要重新跑跨UID和消息边界回归。

最小真实执行切片：单run/revision、Node预分配fullholder、固定批准image+资源+输入/输出、真实独立guardian、真实Docker/cgroup受限payload、可执行批准的固定计算并产出真实结果。模型路径也必须经guardian+现有ledgered broker；不能保留controller直连provider/绕过guardian的broker capability。若模型路径尚不能围住，不将general A1标为已启用。代码集成可完成但部署保持不切换；真实付费provider验收不在当前授权内。

## 协议与最小权威projection

v2固定 `/v2/authorized-runs/execute` 与同namespace GET/DELETE；无v1 fallback，所有A1 fetch/client禁止redirect。v1仅保持reviewed契约，并在Python入口严格拒绝A1参数进入reviewed handler。

RPC读取独立ticket/dispatch/fullholder/requestDigest headers，拒绝重复header、未知字段、非法数字、过大body、压缩/非canonical envelope。effect digest仍是现有Python兼容canonical request；票据、holder、凭据不进plan、payload环境或effect digest。Python自行重算digest并比对header，随后在线交Node核对immutable binding；本地ticket验签最多预筛选，绝不代替claim。

`POST /api/internal/a1/grants/{dispatchId}/claim` body沿用fullholder+requestDigest+ticket；renew/status沿用fullholder+requestDigest，不需复用已过期初始票据。service principal来自guardian可信启动时明确注入的专用credential provider/file；固定Node origin+TLS trust，无payload URL、环境fallback到RPC/provider key、自动生成凭据或打印凭据。RPC shared bearer不是principal。instance/deployment/signer/outcome kid/fingerprint必须匹配Node服务身份及既有binding。

claim同一writer tx返回协议版本化projection（只有start，或精确reconcile查询需要时）：
- runId、revisionId和numeric revision（必须分开，当前GuardianBinding.revision字符串实际对应revisionId，不能混为HTTP numeric revision）；userId/projectId；dispatchId；executionId/instance/startNonce/epoch。
- approvedContentDigest、canonical manifestJson、requestDigest；serverNowMs、leaseUntil及明确server lease duration。
- principal instance/deploymentId/signerId/outcome kid/keyFingerprint。不得返回bearer、nodeLeaseToken/hash、private key、账本价格细节。
- manifest内已有的image/input/resource policy身份，不另信RPC镜像字段。guardian daemon identity/storage generation及owner marker来自独立operator配置与真实engine fingerprint，再与批准image比对并落不可变本地绑定。

projection必须由Node在现run锁内重新核对当前approval、manifest、funding epoch/freeze ledger、principal、dispatch、holder后生成；不得由Python从解码ticket或payload拼造。Python使用严格duplicate-key解析，重验canonical manifest bytes与现`bioagent-approved-content-v1\n`域hash，核对run/revisionId/numeric revision/owner/project/image及effect digest。必要的执行策略完整内容应由受控snapshot projection返回并重验其digest，不能凭digest自行构造资源配置。

## 跨库流程、不可重试边界

Node tx与guardian SQLite及外部Docker/provider不构成一个原子事务，设计不声称它们原子。

1. v2校验+无副作用preflight；Node在线claim才是started授权。只认action=start；reconcile只读现holder状态/结果，不能重起子进程。
2. guardian可信bootstrap安装不可变projection、固定sender/engine、真实daemon identity并commit本地journal。Node claim后本地crash留下claimed/unknown；不得重新claim新holder或从本地空表推断没执行。
3. 每个effect有不可复用operationId、phase（Docker create/start或provider request）、canonical payload digest。Node新增effect-admit在run锁下检查当前authority并记录exact holder/operation/phase/digest的admission；duplicate仅reconcile，不能再送一次。
4. guardian最后发送入口使用同一串行fence state（不是调用完status后再解锁调用外部SDK）：检查本地durable deny、exact binding/operation、当前online admission及保守lease deadline；持久记录sending/unknown之后才交唯一effect sender。固定engine/broker的实际write/start入口必须在这个序列化范围内，不向worker返回可稍后使用的engine/permit callback。
5. 外部I/O在数据库事务外；发送已开始、响应丢失、sender退出、commit失败，统一保持unknown及admitted/inflight，禁止重发。外部系统可在本地停止后才处理已发送字节，因此必须独立daemon/provider/ledger reconcile，不能以socket关闭或进程kill证明副作用未发生。

## 撤权确认与lease预算（安全语义必须明确）

- Node cancel/撤权首先写pending并阻止新claim/renew/admit。HTTP返回cancel_requested/pending，不宣称已撤销所有副作用。Node数据库状态变化与远端effect不是分布式瞬时原子操作。
- guardian独立control loop与effect loop：stop在同一fence序列化域commit不可逆deny；之后不再释放新的发送操作。已获admission/已开始发送的操作不能召回；报告inflight/unknown，不能报告无副作用。
- 至少区分`cancel_pending`、`deny_committed`、`effects_quiesced`、`cleanup_verified`。guardian durable deny ACK只能确认未来新admission被禁止；不能据此退款/关闭。若停在预检与send间，必须在最终send入口观察deny；若send已越过序列化点，则它是已admitted in-flight，停止只能追踪/清理，不可改称从未发送。
- 只有所有活跃effect已确认为终结、所有sender通道无未决命令、真实容器/进程树清理完成、模型账本无未决reserve/charge，才可能报告quiesced/cleanup。无法确认则无限保留unknown，不启新holder。
- 现Node holder lease 30秒：建议renew间隔5秒、HTTP connect/read总budget≤2秒、guardian安全余量≥3秒；失败第一次即禁止新effect并发起stop，不等累计重试。具体数字在Linux实验记录后固定。用发请求前monotonic时间+服务器授权剩余duration的保守上界计算deadline，扣掉RTT/安全余量；不能直接把远端wallclock与本地wallclock等同。更稳妥由Node返回serverNowMs+leaseUntil，客户端截止基于请求开始monotonic，不基于响应到达时间延长租期。
- guardian必须有独立watchdog/supervisor：RPC/controller死锁或被SIGKILL不停止租约监管；guardian重启先恢复durable deny/unknown，不恢复可执行状态。独立UID、socket目录/DB权限、无payload可见Docker/provider socket是运行前提。此计划不修改现凭据权限。

## 真实集成验收（不能用mock claim/签名冒充）

1. 私有真实Node/Prisma authority +正式HTTP routes +真实P256测试key/principal；Python v2 HTTP进入真实client，获得真实claim。两个进程并发同dispatch只允许一个start；duplicate/reconcile/响应丢失/Node换lease/错owner或instance均不重新派发。
2. Linux不同UID的真实guardian/data/control进程，真实SO_PEERCRED、只读受控配置；wrong UID、same UID假隔离、重复帧、超时、错误server UID、重定向均拒绝。probe只是该项的已有前置，不是全部验收。
3. 真实受限engine执行一次无网络固定批准计算，审计实际create/start/子进程及输出bytes。worker没有Docker socket/provider密钥，不能绕过guardian。A1 payload image/limits/mounts/env/pid/net等用实际inspect与进程事实核验，不能使用FixtureDockerEngine的print结果代表生产A1。
4. 可控barrier停在claim后、本地admit后、最终send前、Docker create后start前、provider发送后响应前；撤权/资金epoch quarantine/取消/lease expiry并发。拒绝发生在最终send前时副作用计数0；已发送则真实unknown/inflight，绝不伪造0或refund。
5. kill RPC、controller、effect sender、guardian；掉Node连接、丢claim/renew响应、填满journal、crash commit、过期后重启。独立watchdog仍拒绝新effect；stale holder不能create/start/provider send；所有不确定operation不重放。
6. 真实daemon exact id/owner/image+storage generation清理、cgroup populated与CPU计数采样；模型usage只取真实ledger/provider可校验记录。Linux本地HTTP sink可测试传输/超时但只能标protocol fixture，不冒充真实付费usage。已签Ed25519回执只认证声明，Node必须有对应cleanup/usage backing verifier才能接受终结与结算。
7. 旧v1 reviewed回归、v2→v1 307/308陷阱（0旧executor调用）、当前资金/refund断言不变。成功最小slice证明实际受权运行；未完成清理/usage链的路径继续unknown，不以“所有请求404”算下一批完成。

## 审查前待决，不应边实现边扩大范围

- 确认PR437准确overlay与Node候选的整合基线；本地guardian frozen文件只作已读证据。
- 审查Node effect-admit与cancel pending/deny ACK的序列化契约：允许已admitted in-flight的事实需明确，不承诺撤权瞬间撤回外部I/O。
- 审查production engine的唯一effect capability与独立supervisor生命周期；缺任一不能将_require_online_a1_grant改成开关。
- 确定真实cleanup/usage backing验证归属与可执行最小slice；实现和隔离测试完成后另行评估生产切换，不自动部署。

## 独立审查补充：三个实施前硬契约（覆盖此前笼统operationId表述）

### 1. 业务effect槽位、阶段DAG与额度是权威；operationId只是传输关联

唯一operationId不足以防止换ID重复create/start/provider调用。Node effect-admission表必须同时拥有不可绕过的semantic slot唯一约束与状态迁移条件。

- 每个exact holder（run/revisionId/dispatch/fullholder）只分配一个容器generation，slot `container:0`。DAG为`unallocated → create_admitted → created(exact daemon/storageGeneration/fullContainerId) → start_admitted → started → stop_pending → observed_stopped`。每个phase只有一次admission；新的operationId不能新建第二个slot、跳phase、修改payload digest/镜像/资源/owner或换containerId。create回执不确定时slot永久unknown直至独立reconcile，不能以新名字重建；start必须绑定已验证created节点的同一fullContainerId与daemon代次。
- model slot由可信broker/ledger分配并绑定现有唯一reservation、requestId、canonical request digest、holder、批准模型策略/版本、单次token/cost上限和累计request/token/cost预算。先在ledger事务完成reserve/额度扣占，再允许对应slot唯一provider-send。换operationId/requestId不创造预算或第二次使用同一reservation。新的合法模型轮次需要新的可信ledger allocation及额度检查，而非worker自报序号；重复内容是否是合法新轮次由受控agent流程与预算判定，不能仅凭hash相同就推断重放。
- guardian journal同样持久slot/phase/DAG和quota projection，核对Node admission完整slot键；它不能仅用operations(operation_id)去重。Docker identity/ledger receipt是阶段推进证据，worker传来的字符串或布尔值不是。SQLite唯一约束与条件UPDATE必须覆盖semantic slot，即使两个进程使用不同operationId并发仍只一个获准effect。

### 2. 最终发送线性化点必须短、有界，与stop共用同一序列化域

可信sender不是任意SDK callback。effect fence只在一个短事务/锁内核对exact slot、guardian generation、admission、payload digest、deadline与durable deny，并把这条固定command持久转换为`sending/inflight`；这是本地最终发送许可的线性化点。该点之前stop胜出则不能发送；该点之后command已成为inflight，不能再宣称可撤回或保证外部0 effect。

将bounded command置为sending后交给唯一受监管sender执行；其Docker/provider socket/endpoint完全固定，worker没有其他发送通道。外部SDK调用、网络I/O、等待响应/进程退出均在锁和数据库事务之外。不能跨整个HTTP SDK调用持SQLite写锁，也不能让stop等待无界handler。禁止一个已有sending命令在sender层又排成可无限延迟的未审计队列；采用单活跃slot、有界IPC write/deadline和独立进程硬超时。sender death、IPC写入后丢ACK、deadline前已线性化而稍后才被daemon/provider处理，均保留inflight/unknown并禁止重试。

control loop独立线程/进程且独立于effect工作队列；数据库busy_timeout/每次控制请求总预算必须明确有界。若存储写锁或I/O不能在预算内提交deny，就返回/保留stop_pending，不伪造denyACK。`deny_committed`只表示从其提交点起不再把新command变为sending；不得用这个ACK声称已inflight命令没有副作用、通道已drain或账单可结清。任何外部effect跨Node、guardian与daemon/provider不存在可假定的原子事务。

### 3. Admission是绑定当前guardian代次的短期一次性许可，重启绝不继承

Node admission至少绑定：exact holder、Node批准内容digest/effect requestDigest、server-registered guardian generation、semantic slot、phase、operationId、canonical phase payload digest、已分配container generation及必要exact containerId/daemon generation，和短expiresAt/serverNowMs。模型还绑定可信ledger reservation及预算策略。Node在同run写锁下核对current approval/funding/principal/lease，只有全部匹配才能签发/返回该admission。

启动时由可信guardian supervisor生成process boot identity并通过专用principal在Node登记一次guardian generation；不得由worker/payload/ticket任意选择、复用或覆盖。Node和guardian都持久记录该代次，许可只对该活跃代次生效，effect deadline不得超过holder lease剩余期限，且每phase短deadline（建议≤2秒，最终值由Linux测量和审查固定）。本地deadline仍用请求开始monotonic和Node剩余期限保守换算。

guardian或sender重启时所有旧代次许可无论是否看起来未过期都不可执行；已admitted/sending记录只能reconcile。新的guardian代次不能自动把旧记录复制成ready，也不能为unknown holder生成新slot/holder/container。需要Node受控恢复流程及真实旧sender/容器/ledger状态证明后才能决定是否只读恢复结果；本批默认不自动重派。duplicate请求只返回同slot的既有状态/结果恢复路径，绝不再调用engine/provider。过期许可、跨代次许可、phase/digest/containerId篡改一律拒绝。

### 必增验收反例

- 同holder换operationId并发两次create，仅一个container generation；start-before-created、第二个start、新containerId、不同daemon generation均0新增发送。
- 相同reservation换model requestId、相同requestId换digest、并发耗尽预算、重复response/unknown请求，不触发额外provider send且不降低已保留额度。
- 最终短锁前后分别放barrier与stop：锁前stop使send计数0；锁后只记录inflight，不测试或宣称0 effect；stop不会被阻塞的SDK占用锁，能够有界返回deny或pending。
- guardian/sender重启后重放未过期旧admission、修改boot generation、跨phase复用许可，全部拒绝执行；已发送而未commit结果保持unknown并且restart send计数不增长。
