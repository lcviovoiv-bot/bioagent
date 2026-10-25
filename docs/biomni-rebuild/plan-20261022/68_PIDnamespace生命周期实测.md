# V4.3 PID namespace 生命周期实测

日期2026-10-25；基于已合main `6f73d4e1287df74a51a3f23537950b777e727a9c`，只增加独立探测脚本及证据，不接入生产worker，不改A1能力flag。

## 问题与冻结验收

既有killpg反例证明setsid后代可逃出原进程组。此次换一个有限假设：在unshare用户/PID namespace中，以namespace init为退出边界，即使后代setsid，也应在init退出后终止。

执行前已在research.md R-002冻结：必须先从宿主观察到三个同uid、随机token匹配的存活合成进程，记录PID/starttime/boot ID/namespace inode，确认三个session及与监督者不同的PID namespace。然后分别正常退出init、向外部unshare监督进程发TERM/KILL；一秒观察窗无存活残留，且不能使用逐PID兜底杀进程才能算通过。每个payload独立alarm15秒、固定两个后代，无循环fork/内存压力。前两轮外timeout45秒、Slurm限时2分钟。独立复核发现计时点在管道读取之后，故前两轮不能签收一秒终止时限；PID/starttime检查也不消除数值PID发信号间的竞态。

## 两次执行及负结果

- 首次源码160358c54455636a467bc565eeef4e5b8425156b，作业6335752失败1:0。计算节点系统Python3.7不允许对已完成communicate的关闭管道再次communicate；异常发生在finally。原始traceback保留，不能把这次当隔离通过。
- 新原因重试：源码226b2f0bafeb78e1cbd43560c6acd0a4846dad7e仅增加drained状态避免重复管道读取，验收及负载不变。作业6335870在cn6175，COMPLETED0:0。
- normal、parent_sigterm、parent_sigkill三场景均先观察到三个存活、不同session且同一新PID namespace的进程；inner PID1确认，退出码分别0/-15/-9。
- 三场景的survivors_before_fallback及fallback_killed均为空。代码时序与自退出前结束相容，但没有触发/检查单调时钟数据，不能将推断写成实测延迟；也不声称僵尸已彻底reap。

真实命令：在独占目录 `~/v43-pid-probe-226b2f0b` 提交ft_test、1node/1task、2min的Slurm job，payload为 `PYTHONDONTWRITEBYTECODE=1 timeout 45 /usr/bin/python3 scripts/biomni-audit/probe-pid-namespace.py --out result.json`。

结果原始SHA256：4065d3c0177134de4eee58634584db752cc84a21be2003684912c9c377ea9391；日志fb35524c76f3ffddf3d2e206a33671bffafce0c1ba79c97a2d0bdd2741286546。第二版上传脚本原始SHA256为660ae682b672b160cd23e94c4278274d6d68dc303de9252b9ff68382f7027b28。Windows git archive输出CRLF，因此还记录并核验其LF规范化hash与对应Git提交内容一致；不能把原始字节hash差异误判成源码不同。

## 结论与限制

### 第三次：带触发时刻的测量

独立复核指出前两版计时不足及后代数字PID兜底的复用竞态。主控修正源码bc3566011bc7e07a61fcc5b53ce50781fcedcc7b：先记录触发/检查单调时钟，再读取管道；unknown读取状态阻止通过，不再向后代数字PID发信号。失败仅控制Popen拥有的未回收监督进程，并等待已设定自限时的合成负载。外timeout改75秒，作业仍2分钟；原合成负载及一秒判据不变，新增仪器修复是本次重试的新理由。

作业6347842在cn6175完成0:0。该次固定三进程负载中，TERM/KILL触发后分别约97.4ms、57.4ms完成“全部已观测身份gone”的检查；normal在外部首次检测init退出后约0.238ms完成同项检查。三场景均无后代数字PID信号，无监督者兜底kill。原始result/log分别归档为pid-namespace-timed-result.json、attempt3-instrumented-passed.log。

这些是该次观测延迟，不是通用性能上限；normal计时不是内核实际回收耗时。第三次为主控修正版重试并经独立只读审查，不是独立团队复现。可签收本次有限计时机制证据，仍不能签资源配额、任意动态后代、真正reap、生产隔离或A1验收。

该固定合成负载下，`unshare --kill-child=KILL`监督模型得到有限正证据：先观察到活的脱离进程组子孙，结束检查未发现这些身份仍存活，且未执行fallback。一秒终止时限及彻底reap尚未验收。TERM/KILL发给外部unshare，结果是其父死亡联动与namespace init终止的组合效果，不是一般任意父进程死亡自然清理整树。

本轮不验证：Slurm真实cancel、累计CPU/内存/PID配额、mount/文件输入消费、网络出口、同uid宿主文件隔离、真实agent.go/工具循环或科学等价。namespace进程回收通过不表示systemd模板或实际RPC worker已使用该机制。

下一步只做两个有界阶段：先在最小合成文件系统验证只读输入/私有写目录与网络namespace；再提出满足运行级资源预算和worker协议的最小执行器方案。缺任一合同仍保持fail-closed，不把此脚本直接替换生产沙箱。

## runner/CI事实刷新

用户提供runner21监听器回执后，主控用带新查询参数和Cache-Control:no-cache的GitHub API复核：biogenius-win-runner为online+busy，run40175465425绑定base6f73d4e且in_progress；checkout/setup-node完成，npm ci在执行。其余三个workflow仍排队。记录此前offline采样与当前观测差异，不宣称缓存是唯一确定原因，不把瞬时renew异常判为永久故障。最终CI仍未签收。
