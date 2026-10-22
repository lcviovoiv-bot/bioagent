# Qclaw 派工单：QC-01 → QC-02 → QC-03

主控签发：2026-10-22，V2.1。状态：**已指定，待接收回执，尚未记作运行中**。任务书供用户转交，尚无 Qclaw 接收/执行证据。

## 先确认所有权，不另造重复合同

先返回 owner、任务编号、工作树绝对路径、branch/base/head SHA、未提交文件、你实际负责的旧 PR 和独占文件。旧 PR 作者均为同一 GitHub 账户，主控无法根据账户判断运行中的 agent。发现同一文件已有其他人修改，停止冲突写入并报告主控；不 reset/clean/覆盖。

实现基线 #187 `8594b25080ffb6ed0b47b13db72de9c6a5bd2da0`；计划 #191 `e341e538b725b584bf840ba2a439caac5021a60e`。先 fetch，并将对应 HEAD 与 [12](12_PR与审查快照.json) 比较；有漂移先审新 diff。确认自己负责的原 PR 可直接小修；否则由主控指定新后续分支 `qclaw/biomni-execution-fixes-20261022` 的 base 与选取提交。不要把旧 #164 分支整棵树合回，覆盖 #187 已验证链路。不要 force push 别人的分支；API SHA 不同先比较 tree/blob。

原 W09 是科学闭环，PR #199 的 W09 是 dispatch；原 W12 是后台治理，PR #200 的 W12 是额度。后续使用 QC 编号，任务依赖仍按原 T/W 清单。

## QC-01：先修合同缺口与 HPC stub 脚本

### QC-01a：会话身份、快照和命令参数

#192 `ee74ac019acc8167a80bf9b639a0cd03d769e406`、#198 `b3fadef2038c6c1f3bd46eeb4aaa6726bbde235c`、#199 `74a8e101a23862f610e086a21328bd94009dda14`。

独占 `src/lib/agent/runtime/isolated-session.ts`、`src/lib/agent/runtime/session-executor.ts`、`src/lib/agent/exec-dispatch.ts` 及三项对应测试。

1. `A.checkpoint()` 生成的 seq1 快照当前可被 `B.restore()` 接受。恢复必须匹配可信 session/owner/project 和会话版本，单调序号不能替代身份绑定。快照/namespace 中的嵌套对象需防御性复制并重新验证；引用修改不能改变已批准快照。不要使用 pickle 反序列化不可信状态。
2. `bash -c <scriptPath>` 对 `/scratch/project a` 发生 shell 拆分。优先 `bash <scriptPath>` 形式的独立 argv；代码通过文件/stdin，与路径分开处理。测试空格、引号、换行、shell 元字符和路径越界。不能靠前端禁字符代替服务端执行安全。
3. 三个模块目前不 fork、不 mount、不 kill 实际进程。保持这种状态的说明准确，不把数组里的 PID 清空当成真实进程树已清理。

### QC-01b：HPC smoke 正确退出与可复现证据

#201 `730b842c50dcd945ae0d9fe42443a2986ed0f5bc`；独占 `scripts/hpc-smoke/` 与新增 `tests/hpc-smoke.test.ts`（或同职责 stub 测试文件，登记准确名称）。本包 **只运行本机 stub**，不连真实集群。

- success 若遇 FAILED/CANCELLED/超时必须非0；fail 必须符合预期非0作业 ExitCode；cancel 必须有最终 CANCELLED 和无运行后代证据。SSH/scp/调度命令失败不能被最后一次 tail 成功掩盖。明确区分 queue 暂时无记录与真实终态。
- 当前脚本只在本机生成 job 脚本，然后让远端直接执行该路径；不要假设共享文件系统。显式 stage 到独立远端 run 目录，路径和参数安全引用，拒绝不合法 queue/account 等参数。
- 输出路径不能硬编码 `$HOME/hpc-smoke/success`。使用唯一 run 输出目录，成功后下载真实 `probe.out`，校验预期字节、size、SHA256，与 run/externalId 绑定。
- 解析 submit 成功后立即原子保存 `submitted.json`（runId、externalId、bundle hash、预期路径、状态），再开始 poll；恢复读取此记录并只查询既有作业，不重复 yhbatch。模拟 submit 后进程退出，重启后只发生一次 submit。状态写入前发生不确定提交，必须留 unknown 并对账，不能盲目重投。
- dry-run 不写本机/远端业务目录，不 SSH、不提交。用 fake ssh/scp/yhbatch/yhacct/yhqueue 测试脚本真实退出码；不通过设置真实 `BIOGENIUS_HPC_BUDGET_AUTHORIZED=1` 绕过预算授权。
- #201 EVIDENCE 声称发生过 live success/fail/cancel 和 externalId reread。本轮主控未独立复核；补脱敏 run ID/时间窗、原始命令退出码、stdout/stderr、artifact hash、scheduler 记录和预算来源。重查询取消作业不能称 crash-restart 或 Nextflow cache resume。不要删除历史失败结果。

### QC-01c：回调与挂载门禁边界

#181 `adafd6667a5f5a89f492ed3d5127e436873b8018` 的 JSON 数组签名已修；传 lastSeq 能拒旧回调。真实 adapter 必须以 execution identity 分区持久 lastSeq 并用终态 CAS；省略 lastSeq 仍可能接受旧 seq，不允许在真实入口省略。

#190 `8e18bafe38589e7d4a4fd8e6aa510ff9157f94be`、#196 `b2e5d1916be0299284424940ba1ba4c8246b7d1d`、#197 `2cd5204ade37d1b80c5255a534728e24b4a5ce20`。

独占 `src/lib/hpc/lifecycle-contract.ts`、`src/lib/references/mount-preflight.ts`、`src/lib/references/readonly-mount.ts`、`src/lib/references/nextflow/submit-gate.ts` 及对应测试。truthy hash、readOnly:true、caller GPU/assembly 布尔只能算声明；与现有 `registry.ts` 实际 manifest/bytes/hash 校验组合后才可判定可用。`registry.ts` 若需修改先回执登记具体文件，避免原资源 resolver 工作树 WIP 冲突。

## QC-02：真正的隔离持久执行服务

在 QC-01 复审后，主控提供新集成 SHA 和接口。候选新目录 `services/biomni-worker/sandbox/`、独立执行协议/隔离集成测试；`adapter.ts`、worker 主调度、runtime store/billing、运行 API 归主控，你提交最小接线建议。不得删除现有 A1 fail-closed 条件来制造成功。

先提交隔离设计与环境探测结果：实际 Linux runner、可用 container/cgroup/user namespace 或等价边界、非 root、资源限额、只读代码和参考库、私有输入/结果目录、网络默认拒绝、环境变量白名单、无宿主密钥/套接字。仅 process group 或 child_process 不是任意代码沙箱；逃逸 setsid 后代也必须被同一 cgroup/container 边界终止。环境无此能力则诚实 blocked，可继续离线开发，不能降低验收。

真实执行：同一 run Python 块1赋值、块2读取；R/Bash 经真实文件和 hash 交接；返回结构化 stdout/stderr/exit/elapsed/截断/图；准确记录实际工具调用数和预算停止。检查点只持久 JSON 安全状态并绑定 scope/版本；不宣称任意 Python 对象完整恢复。

Linux 隔离验收至少包括：跨块变量真实持续；R/Bash 实际解释器运行；跨 run/用户/项目目录读取拒绝；只读目录写入失败；凭据/宿主 socket 不可见；超时、取消、抛异常和 worker 崩溃清理真正的直接/孙/setsid 后代 PID；恢复不回滚新序号、不跨 scope；原 #187 固定函数实际产物仍可入库、一次结算和授权下载。单测 mock count/PID 不能替代这些证据。R 或隔离运行时缺失，报告精确缺项与所需安装，不自动下载。

## QC-03：实际 Nextflow / 参考库 / 生命周期接线

等待 QC-02 OS 边界、WB 的必要权限/额度接口及主控新 SHA。先做本机 disposable adapter/stub integration，live 需要独立具名环境、账号、资源/费用上限和执行窗口授权。

冻结批准 bundle 的真实字节，审批→preflight→实际 submit 必须同一不可变 snapshot hash；portable config、pipeline commit、container digest、reference manifest 都绑定同一 run。制造审批后/校验后改写，必须拒绝或仍提交原不可变字节，不能存在 check-then-read 漂移。真实 mount 表/容器内写入反例证明 readonly，不能仅返回标志。缺库、错 assembly/index、GPU/完整权重缺失必须拒绝。

将 callback/poller 绑定同一 scheduler externalId/attempt；鉴权、重复、乱序、重启、终态CAS、cancel、resume、resubmit 分清。scheduler reread、Nextflow `-resume` 和新 submit 是三个不同动作。live 前保留未知执行态和唯一资金权威，不因网络断开就退款重投。

10 类参考库按 [13](13_能力后台参考库范围.json) 完整登记；FSx 泄露清单只提供线索，不是可下载许可或可用证明。每类记录来源/版本/许可、assembly、index builder、工具/container、bytes/hash、宿主/容器路径、预算和最小调用。未有数据标未知/blocked；不自动拉大型库/权重，不猜私有路径可用。

## 操作与交付

优先在独占工作树运行已安装 CLI，按分支实际存在文件选择：

```powershell
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/isolated-session.test.ts tests/session-executor.test.ts tests/exec-dispatch.test.ts
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/lifecycle-contract.test.ts tests/mount-preflight.test.ts tests/readonly-mount.test.ts tests/submit-gate.test.ts
node node_modules/typescript/bin/tsc --noEmit --incremental false
```

Linux shell/stub 测试交付实际环境与 exit code。新测试名回报主控，**主控唯一修改共享 CI**。不要在共享 node_modules install，不改依赖版本修补环境，也不执行真实 HPC/生产系统修改。

每包交付 base/head/tree SHA、准确文件、旧反例输出/修复后日志、命令和 exit code、CI run、真实调用点、未接线清单、环境/输入/产物 hash、实际限制/成本与回滚。先 QC-01，小 PR，主控复审后再 QC-02；不提前宣称三语言、A1、HPC/GPU 全部完成。WB 的权限、账务、DAG、后台文件不得改。共享 schema/CI/审批/运行账务和计划由主控集成。
