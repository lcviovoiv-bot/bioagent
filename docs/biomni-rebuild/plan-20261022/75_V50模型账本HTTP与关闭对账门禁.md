# V50：模型账本 HTTP 与关闭对账门禁

日期：2026-10-26。基于 V49 `00d84aa0766e32fe79d4278a0cb9b9ce7bdc2593`。最新 main 刷新到 `a719ad2e`，本轮未合入无关 UI/支付页面改动。runner 21 刷新仍 offline，未重复派发 workflow。

## 本轮交付

新增 `services/biomni-worker/ledgered_broker_http.py`，将既有持久化预留/供应商桥接接成独立的任务鉴权 HTTP 服务。它绑定 loopback，复用固定 DeepSeek HTTPS 目标及已有协议白名单。服务端按 run/revision 从 SQLite 恢复原审批，不信任请求携带的价格、预算或审批对象。

1. 每个 run 使用独立 capability；错误 run、revision 或 capability 拒绝。供应商全局 token 不能替代任务 capability。
2. 每次 POST 必须携带稳定 `X-Biogenius-Request-Id`；原 ID + 原字节返回持久化缓存，原 ID + 新字节冲突，未知结果拒绝重发。
3. 以运维验证的完整模型输入窗口作为保守 prompt 上限，每次发送前持久化全额报价。服务没有内置“已验证”模型/价格配置；未配对或审批不能覆盖完整上界时拒绝。
4. usage 总 token 若存在必须与 prompt + completion 相等；重复 JSON 字段、缺失/无效 usage 均不能结算为零。未知结果保留预留并阻止继续消费。
5. 单个账本只允许一个 listener 持有 POSIX 排他锁。获得所有权之后才恢复 interrupted calls；第二个 listener 不得把在途请求改成 unknown。退出时等待 handler 排空后再释放锁。
6. 新增可信控制面 `close_run`：拒绝仍处于 reserved 的调用；关闭持久化且不可通过新请求绕过；关闭后仍能读取已结算缓存。unknown 即使关闭也保留资金，不能标记可退款。
7. 鉴权 GET usage 返回完整审批输入哈希、model/rateVersion、逐调用 usage/状态/哈希和保守成本总额，不返回提示词、答案或密钥。只有 closed + 全 settled + 无预留 + 未 blocked 才返回 `reconciliationReady=true`。

接口和运维配置见 worker README。运行代码、测试、云端测试包及源码哈希见 `../evidence/v50-20261026/`。

## 验收与范围

- WSL Linux：41/41 通过。
- 云端真实 Linux：同一源码的 41/41 通过，使用独立 DynamicUser 临时单元，PrivateTmp/NoNewPrivileges/ProtectSystem=strict/ProtectHome，MemoryMax=256M、CPUQuota=50%、TasksMax=48、RuntimeMaxSec=90。
- 测试使用真实 HTTP、真实私有 SQLite、**模拟供应商和费率**。没有携带真实模型密钥，没有新增付费调用，没有改动生产应用或钱包。
- 验证两任务隔离、实际 HTTP 缓存重放与 body 冲突、监听排他、启动恢复、unknown 保留、关闭后的消费拒绝、重复 HTTP 头拒绝；另含既有账本并发、存储权限、超额和 broker 出网白名单测试。

严格地说，这是**账本 HTTP 服务与对账前置条件通过**，不是生产钱包已接通，也不替代 V49 的真实模型科学验收。

## 下一阶段固定接线要求

- 审批事务明确固化独立的模型费率版本、模型费用上限和输入上下文来源，不能从计算账单余额猜测模型授权。
- 控制面注册不可变 run/revision/inputHash/model 审批，并把单 run capability 安全交给对应 A1 controller；不公开注册接口，不放进生成代码环境。controller 必须提供稳定请求 ID，并关闭 SDK 隐式重试或保持同一逻辑调用的 ID。
- A1 结束并完成进程树清理后，控制面关闭模型审批，再读取并验证输入哈希/model/rate/全部调用状态和成本回执。
- 业务账本按唯一 run + revision + rateVersion 幂等对账；unknown/overrun 保留待核对，不退款、不重执行。使用批准保守费率的数字不可冒充供应商发票或缓存折扣后的实付。
- 最终集成版本需要恢复 runner 后执行 CI；本轮未开启生产模型计费或执行门禁。跨架构严格科学数值差异仍保留为 V49 未通过项。
