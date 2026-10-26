# 计划 V2 复核记录

日期：2026-10-22。范围是计划的完整性、事实边界与可交接性；不执行或代替产品验收。

独立只读核对：原始任务/能力/后台补充映射；#187实际运行时与未验证能力边界；advisor检查完整39任务、17验收、PR叠加和协作/生产权限。

发现并已修正的计划问题：

- 工作包覆盖缺T01：纳入W00源码锁与基线清点，自动检查工作包覆盖全部原任务。
- 生成器可能清空领取记录：保留14已有claims；09不再重复存claim_state，14是唯一状态源，validator拒绝冗余领取状态。
- 生成文件维护口径冲突：明确改task_updates/build_plan源元数据后生成09/10/13；12快照和14领取记录独立维护。
- 单PR CI不能调用其它分支尚不存在的测试：明确每分支自身接线，集成齐文件后再运行统一矩阵。
- live HPC窗口可能拖住可独立工作：W13可在W04后先用187实际API验证浏览器，W14在W05/W06后先隔离挂载；原T退出条件不删减。
- 第51轮旧文档16字段订正：当前schema_keys精确集合15项，84能力/11discipline/27flags/80端点记录分别解释。

最终advisor定向复核判断：当前版本可交接派工，未见新增阻断；开工前由主控W00刷新实施者、head SHA和文件所有权。

结构检查命令：

```text
python -B build_plan.py
python -B validate_plan.py
python -B task_brief.py W01
```

结果：39任务、12阶段、17验收、24能力域、28后台入口、10资源族、18工作包、8条当前复审问题；原任务字段/依赖/验收与A01–A17文本保留；两个DAG无环；链接和PR映射有效。重建两次生成内容一致。本检查不证明任何新增科学、HPC、生产部署或A组完成。

本次文档交付没有安装依赖、连接生产、运行付费模型或合并业务PR。
# V2.1 主控具名派工复核（2026-10-22）

本轮新增18个精确HEAD定向审查与38个PR状态快照，组合合同测试285通过；12项当前开项见15。旧版下文按历史日期解释，不代表旧缺陷仍全未修。

独立advisor审查15/17/18/19与validator后提出三项修正，均已落实：允许领取状态真实推进但活动态必须有回执/branch/base/files；归属检查覆盖规范化父子目录重叠及主控独占范围；WB-03只依赖首批实际RBAC/审计接口，不等28页全部实现。

在单独临时副本做6项协调校验：待回执有效、无回执running拒绝、有回执running接受、主控目录子文件冲突拒绝、另一实施线目录冲突拒绝、路径越界拒绝，全部符合预期。没有修改外部agent的工作树。计划结构/原冻结依赖与验收/确定性生成检查通过；没有因此批准真实HPC或生产发布。
# V2.2 WB-01 集成复核与三线启动

已收到2026-10-22 14:45 WorkBuddy回执，按六个完整远端SHA读取并校验Git blob；选取12个新源码/测试文件接到#187后代，未导入其他PR的workflow。主控复审关闭7个原finding ID；另补授权未知action/空标识、验收非法/重复ID与未解决blocked完整通过、所有单项账务操作不安全总额的负例和防护。

隔离依赖后的组合测试339通过（153合同+186原runtime/产物/审批/资源，包含4个真实上游工具链用例）；PythonRPC11和增量迁移5通过，完整tsc无输出成功。没有以mock身份测试外推Go钱包或完整A1/HPC可用。

保留首次失败：共享generated Prisma client的相对env路径使app client与测试seed连接不同临时DB；改为本工作树独立Prisma client副本后原账务/授权/执行回归恢复。共享依赖未改写/未安装。WSL路径失败后改已安装GitBash，脚本可达但本机缺sqlite3 CLI；完整旧shell guards由精确Linux CI确认，不删除或跳过guard冒充本机成功。

advisor提出的blocked/unconfirmed额外项被完整验收忽略问题已加聚合反例关闭。WB-02首批保留五ops全局super门禁，新增只读tenant接口；普通用户不能伪造OpsAudit.adminUserId，持久租户审计另需主控增量schema。Qclaw正式走自己新分支，不改原作者分支；Hermes独占科学输入盘点工具与证据，三方路径校验无重叠。
# V2.3 PR205与组织审计基座复核

PR205精确HEAD `98c3066caf623f1f4e8dae676c474b5c58b6cc39` 的scope/owner/白名单正确；主控下游修正Go-only会话401和测试先导入singleton后设置临时DB两项P2。未覆写原分支，只选5个交付文件。

新增独立OrganizationAuditEvent模型、dated additive SQL、严格allowlist/完整SQLite trigger语句解析、事务内列/default/index/trigger定义检查、runtime readiness。普通actor无需AdminUser；update/delete与默认recursive_triggers=OFF下replace均拒绝。没有因此声称真实logger已接线或应用生产迁移。

本地13项新接口/存储测试通过，定向51项（包含上述13）和10项Python迁移通过，完整tsc通过。独立advisor未见阻断项，强调WB02b必须调用readiness且不能只捕获P2002；这两点已写24启动令。新实现base为14f6c9225dae787bb72653c027d2a0bb124c3425；WB02b接实际logger，WB03a首批权限前置解除，两包文件/分支/PR分开。
