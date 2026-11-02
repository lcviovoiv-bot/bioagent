# main CI 与环境修复记录（2026-11-02）

GitHub main `f7e37e433c5b98da397d5de399fa1fce1a7fda52` 的 `biomni-integration` run `41368250360` 已实际执行：`linux-contracts` 成功，`node-integration` 失败。Node job `125032945014` 已完成 npm ci、Prisma generate 和 tsc，测试 296 项中 293 通过、3 失败、0 skip。本次失败不是历史额度阻塞，其他工作流仍须逐 SHA 验收。

## 已确认原因与候选修复

原始依据是 exact main 的 GitHub 文件与 Actions 日志，本地旧 checkout 未充当最新 main。

- `a1-plan-resource-limits.test.ts` 和 `approved-a1-input-staging.test.ts` 的隔离数据库缺少平台模型政策，正向审批返回 `a1_model_policy_unavailable` 503。补充只在测试私有数据库中的合法合成 PlatformConfig，保留原 200 与资源/输入断言。
- staging 正向测试还需登记门禁。追加绑定该测试 run/revision/policy 的本地签名收据，并临时配置合成撤权源，执行后恢复环境；这不是外部 broker 证明，也未修改生产策略。
- `upload-session-regression.test.ts` 实际给 4-byte part 发送 5 bytes，流式限额正确返回 413。测试旧断言 400 改为 413，保留流取消、无文件写入及无 received 更新断言。

候选已发布草稿 PR #414，head `721cab42be1f81b3a82d11cdb8563dc088871724`，仅修改三份测试。发布通过 GitHub Git object/ref API。独立审查与天河 Node 回归/tsc 尚待结果，不宣称已修复为全绿，不合并未验证候选。

## 天河 PostgreSQL 环境

PR #411 的 51 文件源码已与远端 `478cae761ca37ff57f529f1c293710bc11d40f03` 全量 blob 比对一致。7281833/7281834 在计算节点找不到编译器而失败，均未运行 PG/Go 测试。之后通过共享 module gcc、binutils、libc/sysroot，短探针 7281895 已实际编译并运行 AArch64 小程序。正式构建 7281896 又发现计算节点缺 bison/flex，仍未进入数据库验收。

继续采用私有用户环境和免费可信工具包，不修改系统、不在登录节点重编译；下一次构建前验证工具依赖。Node CI 回归独立排队，不因 PG 构建准备串行停滞。所有失败日志保留，环境探针不能当支付事务验收。

## A1 与发布

草稿 #412 `3fdb464c2c6a397e32115a3e0b0af97b6a72ec0c` 静态独立审查无确认 P1/P2，但它仍是未注册的 session/identity 原语，缺真正 executor/cancel 配对、批准输入交付、清理证明、完整依赖、真实 usage 和重启恢复。已继续分配具体实现，不能把该切片合并或模拟通过当作完整 A1 上线。

生产未切换、完整 A1 未启用，GO 未成立。
