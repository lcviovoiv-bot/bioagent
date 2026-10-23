# main 合并与退修回执 / 2026-10-23

当前精确 main：`42ca86f4e38fd08a06f0ebb0f271e7e88f09ff5f`。

- 已合 #229：head `298d0bd8848ebc39cbf23a8e717521822360f7bf`；merge `3a78bae685c0dd65ce3e8130f99bf42cc0d53b3a`。
- 已合 #224：head `6ec6f01d23574e6ddc86d0b5162f48ee458702cd`；merge `2ba6df6859f0c0b93cb6a5602d7b28817a5e59ff`。
- 已合 #221：head `d07af74a122f6a5a63ee4e5876012d855efcf10b`；merge `42ca86f4e38fd08a06f0ebb0f271e7e88f09ff5f`。

主控独立验证：#224 的24项、#221 的64项测试全部通过，各自继承哨兵库哈希前后相同；组合审查树 tsc 无错误。这些批次不可相加作为整体平台验收；#221 只验收后端与幂等防重复，不包含 #230 恢复闭环或前端浏览器验收。

## 退修与保留

- #230 / CTRL-230-finalization：结果marker早于计划会话绑定等收尾；恢复可submitted但计划仍未绑定会话。修复：先完成可信幂等收尾或持久最终标记，再CAS；补故障后持久关联断言。[审查评论](https://github.com/lcviovoiv-bot/BioGenius/pull/230#issuecomment-6360196949)。
- #230 / CTRL-230-payload-shape：扫描历史合法JSON null时读取clarificationResult抛错。修复：解析后校验object及完整结果形状；坏记录不得当完整结果。[审查评论](https://github.com/lcviovoiv-bot/BioGenius/pull/230#issuecomment-6360196949)。
- #228 / CTRL-228-shape：isConsoleData只校验数组容器；null元素渲染崩溃。修复：校验元素结构并补未知DTO拒绝；保留null额度语义。[审查评论](https://github.com/lcviovoiv-bot/BioGenius/pull/228#issuecomment-6360197488)。
- #225 / CTRL-225-metadata-budget：执行返回的无界name/mediaType入manifest但不计归档预算。修复：限制条目元数据与manifest/最终输出预算；超限固定错误。[审查评论](https://github.com/lcviovoiv-bot/BioGenius/pull/225#issuecomment-6360410743)。
- #227 / CTRL-227-backpressure：持续poll/enqueue未处理慢消费者背压，单页上限不限制队列。修复：有界pull/背压等待；验证游标不丢、终态排空与取消。[审查评论](https://github.com/lcviovoiv-bot/BioGenius/pull/227#issuecomment-6360411381)。
- #226 / CTRL-226-loader-links：TS输入读取路径使用stat/readFile跟随软链接，未履行任务读取边界。修复：读取前可信路径/链接检查；仅合成fixture测软硬链接，不读真实密钥。[审查评论](https://github.com/lcviovoiv-bot/BioGenius/pull/226#issuecomment-6360412182)。

#231 源码初审无明确阻断，作者测试未独立复跑；五项CI因账户付款/Actions消费限制未启动，属于外部阻塞，不记为测试失败或通过，不要求作者改代码掩盖。#230 同有此CI阻塞；父包 #221 合并后已将 #230 base 改 main。

#216 仍有外部可变scope校验/输出身份不一致；#211/#212 旧冲突/迁移仍由窄包接续，不能整体合；#220/#222 以及QC2需共享样式、后端和浏览器组合验收。Qclaw文件锁保持。

Python inventory默认 exit0 是报告模式约定，strict模式才以非0拒绝；不得把该差异单独判作缺陷，也不得以exit0推断输入可运行，实际门禁调用待核。#226 仍因 TS loader 的链接读取边界退修。

未部署生产、未执行真实科学/HPC或付款动作。合并后main的CI未声称全绿；当前账户额度阻塞新job。上一包必修优先，WB2/4/5/6新功能暂停，WB1/3交付待审；未将未申领状态伪记运行。
