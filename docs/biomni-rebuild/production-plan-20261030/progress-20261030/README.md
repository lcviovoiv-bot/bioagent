# 2026-10-30 实现与证据复核

候选 main：`d2bebf3c3944860cea2a123d31a71460e90dc412`。实际只读源码 checkout 为 `91759bacddf771c223ba8adb2e7de39cdb8e6205`；二者 Git tree 均为 `958a69cb60626535de2a2677ba8e0ed6309b67be`，完整内容一致。不是把旧工作树当作新提交测试。

**41 个整项任务：已验收 0、部分完成 31、未完成 2、受阻 8。生产维持 NO-GO，旧版本与 A1 默认关闭保持不变。** “受阻”任务仍可能已有局部实现；没有整项通过不代表代码毫无进展。

- [逐任务状态、原验收条件、证据与剩余动作](task-progress.json)：41 项均有任务级判定。
- [1686 个工作项对照](work-item-progress.json)：全部保留动作、原验收、来源分段和任务关联。**1686 项仍待逐条件证据审定**；本次没有把任务级源码引用批量变成工作项完成。该文件是完整关联清单，不能称为已完成 1686 项实现审计。
- [计数与原合同完整性](validation.json)、[审计输入](task-review-input.json)、[GitHub 快照](github-snapshot.json)、[下一批任务所有权](next-batch.json)。冻结原合同和全量覆盖不改，历史结论不删除。

## 已验证局部成果及证据边界

PR #363–#366 的 receipt/撤权/绑定/close，#370–#372 的 KMS adapter 与硬化，以及 #378 的离线 WIF→STS→KMS 已合并。`../wif-sts-kms-progress-20261030.json` 和源码仓库 `docs/biomni-rebuild/next/WIF_STS_KMS_OFFLINE_PLAN_20261030.md` 保存 37 个离线测试、限定范围 TypeScript 检查和自动化独立安全审查；这不是全仓检查、真实 KMS 签名或人工安全审批。真实运行环境调查在同目录 `WIF_RUNTIME_EVIDENCE_20261030.json`：broker 进程 active，issuer discovery/JWKS 为 404；磁盘部署 SHA 不等于进程实际加载 SHA。

PostgreSQL 历史恢复演练使用 `710b2891` 二进制，不能计为当前候选迁移/回滚通过。Linux cgroup 探针证明容器环境约束，不能计为 A1 Worker 隔离实现验收。

Airway 790/436/354 是一条已有重算证据的基线；823/454/369 是 Round49 归档输出校验。Round49 PLAN 已找到，修正“PLAN 不存在”的旧结论；原始输入/dds/精确预过滤/R 4.4.2 环境锁仍未找到，因此不能宣称复现 823，更不能混算 790 与 823。追查按既定 2026-11-02 18:00（上海）/最多一个工作日边界；无输入则保持历史参照，不捏造数据。

## 当前 CI

后续补充：计划分支 `78e6121d` 新增 [KMS 签名记录](../next/KMS_REAL_SIGN_EVIDENCE_20261030.md)，报告使用用户 ADC 直接 KMS 签名。主控已离线复验归档公钥、原始输入和 71-byte DER 签名，结果 true，输入/签名 SHA-256 与报告一致，见 [本轮复验](kms-artifact-verification.json)。这是新的局部证据；主控未重跑云调用，验签本身不独立证明调用来源。仍非 WIF→STS→KMS 或 broker 联调通过，T07 继续 blocked。该证据在计划分支，不能表述为候选 main 的运行测试。

五个 run 均绑定上述候选 SHA。public-brand `41021394512`、agent-guards `41021394436`、sku-matrix `41021394411`、ci `41021394508` 在 checkout 失败（`git upload-pack: not our ref`，exit 128），后续测试跳过。biomni-integration `41021394497` 两个 job 未启动，annotation 指向账户付款/额度限制。不能称为代码测试失败或同 SHA 全绿。

随后只读确认 GitHub main 仍指向该 SHA，且本地能解析对应 tree。下一步 CI 维护应核查 runner 的 Git URL 重写/镜像/代理与实际远端可达性，保持凭据权限与全局配置不变；不能因旧 checkout 失败便强推/改写 main。Linux 账单限制需管理员处理，未经授权不增加额度。

## 验收口径与下一步

源码存在、测试文件存在、历史测试通过、当前局部测试通过、真实环境运行、全部原验收通过分别记账。下一批优先离线/隔离数据库可推进的 receipt 并发、文件隔离与复现包、SSE 重连、Nextflow 冻结一致性和后台权限测试。真实身份链、HPC 全周期、授权数据等阻塞保留，不以模拟消除。

本轮复核由主控与工具/产品/CI 三个独立只读审计分工完成；计划更新另做独立审查。发布前仍须完整候选 CI、真实身份和 usage、Worker 隔离、用户链路、同候选迁移/回滚及最终切换授权。
