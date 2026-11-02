# Next 侧隔离联调启动候选

本切片只准备 Linux 启动器和离线守卫测试，**尚未在 Linux／天河执行网络命名空间、nftables、seccomp、Next、Go 或 PostgreSQL 联调**。不执行构建，不提交队列，不访问真实渠道；支付宝身份限制沿用 #419 和 #422。

## 预期运行边界

- 需要可信 Linux x86-64 或 aarch64 的 64 位小端进程、用户／PID／网络／挂载命名空间、`unshare`、`mount`、`ip`、`nft`、`setpriv` 与 libseccomp。缺少功能或权限即失败，不退回宿主网络。要求的绝对程序路径见脚本；不同发行版须在审查后适配，不能静默换路径。天河 ft_test 为主控报告的 aarch64；本批未登录目标节点核实。
- libseccomp 默认将 native ABI 加入过滤器，脚本同时核对进程架构、指针大小、字节序与 libseccomp native audit token，显式保持非 native ABI 的 kill 行为，不增加兼容 ABI。x86-64 和 ARM64 的原始 `clone` flags 均在参数 0；`clone3` 接受指针，仍整条返回 ENOSYS。任一受控系统调用无法解析或添加规则即拒绝。[libseccomp 架构接口](https://libseccomp.readthedocs.io/en/latest/man/man3/seccomp_arch_exist.3/)；[libseccomp 系统调用解析](https://libseccomp.readthedocs.io/en/latest/man/man3/seccomp_syscall_resolve_name.3/)；[Linux clone ABI](https://man7.org/linux/man-pages/man2/clone.2.html)。静态核对不能替代目标内核实测。
- 启动器验证 checkout HEAD 为 #419 `9aa3ea46ac92a57071db45d3915f713db9a7d12f`，逐一按 Git blob 和模式检查受跟踪文件，拒绝未跟踪文件及除 `.next/`、`node_modules/` 外的忽略路径。显式检查根及安装后 npm lock 的哈希、Node 可执行文件、完整依赖树及构建树哈希；拒绝逃逸符号链接和可写构建／依赖文件。检查不信任 Git 的 assume-unchanged 或 fsmonitor。
- 先在受控构建环境完成依赖安装及 Next 构建，然后将依赖及构建树设为只读。使用 `python3 -I scripts/payment-next-manifest.py --checkout <checkout> --node <absolute-node> --output <private-manifest-outside-checkout>` 生成仅供交接的哈希清单，文件须由运行者持有且不可被组／其他用户写入；通过受信渠道记录并验证该清单。**哈希证明后续内容一致，不单独证明谁构建了它或依赖来自可信源**。必须另保存隔离构建、lock 校验、工具链与工件来源证据。
- 启动器创建新的 user、network、mount 和 PID 命名空间，启用私有 loopback，安装 `inet` nftables input/output/forward 默认 drop，只允许本命名空间 loopback；读取 nft JSON 校验规则。将 checkout bind mount 为只读；Next 只继承合成商户所需的允许列表环境，禁用支付主动查询，不继承代理、`NODE_OPTIONS` 或生产支付密钥。
- Next 进程清除 capabilities、设置 no-new-privileges 和 seccomp，禁止创建／加入命名空间、创建 AF_UNIX socket／socketpair、io_uring 与进程注入类调用。清理使用 PID 命名空间及 `--kill-child`；不会手动删除 nft 规则，最后一个命名空间进程退出时由内核销毁规则。`SIGKILL`、主机故障等异常仍需协调方检查残留进程。宿主机、内核、可信系统工具及能进入同一命名空间的协调方均属于信任边界；文件系统命名管道及有权限的宿主进程不是网络命名空间防火墙可单独封闭的渠道。
- 启动后通过 `/proc` 将监听 socket 映射到 Next 子进程，并要求唯一 IPv4 loopback 监听；输出宿主命名空间 PID、Next PID、端口、网络命名空间 inode 及验证过的哈希，不输出凭据。Go/PG 及 #422 harness 必须由主控以其可信流程进入**同一网络命名空间**，以非 root 身份运行 PG，且不能拥有能改 firewall 的权限。`--map-root-user` 的用户命名空间只映射一个 UID，不能假设内部可直接启动非 root PostgreSQL；若主控无法安全加入或部署 Go/PG，停止，不降低规则或改用宿主网络。

## 启动形态（仅在天河隔离条件验证后）

提前准备私有 fixture 根目录和其中名为 `payment_it.sqlite` 的 SQLite 文件。只通过私有环境设置 #422 所列的合成微信测试配置及服务 token，Next 启动器仅接受 `it_` 应用／商户与 `IT_` 平台序列号。命令形态：

```
python3 -I scripts/payment-next-isolated.py \
  --checkout <clean-419-checkout> --node <absolute-node> --manifest <trusted-manifest> \
  --fixture-root <private-fixture-dir> --sqlite <private-fixture-dir>/payment_it.sqlite \
  --port <next-loopback-port> --go-port <go-loopback-port>
```

此进程保持运行；启动成功时输出经过校验的 PID 与端口。协调方必须验证输出 PID 的 `/proc/<pid>/ns/net` inode、进程开始时间、实际 `nft -j list table inet codex_payment_it`、无非 loopback 出口，以及服务、数据库文件、构建物和测试密钥绑定。再由主控进入同一命名空间运行 #422 harness。停止时向启动器发送 SIGTERM，等待其退出；先由主控停止其 Go/PG/harness，避免残留。不要按旧 PID 盲目 kill：若需处理残留，先核对 PID 启动时间和 namespace inode。启动器不删除 checkout、数据库或 fixture。

## 离线验证与剩余事项

`python3 -I -m unittest discover -s tests -p 'test_payment_next_isolated.py' -v` 只测试解析器和拒绝条件，不证明内核规则生效，也不验证 `nft` JSON 版本、Next 在只读工件下启动、seccomp 兼容、PID 映射、异常清理、真实 Prisma→Go→PostgreSQL 调用。以上必须先在天河隔离实验环境逐项验证，再决定是否执行 #422。重型构建和天河提交仍由主控负责。

`python3 -I scripts/payment-isolation-probe.py` 是由主控选择是否在受限任务中执行的轻量能力探针，不提交任务、不启动 Next／Go／PG、不连接任何地址。它仅在新建的 user/network/mount/PID 命名空间内启用 loopback、建立并检查 nft 默认拒绝规则，再在临时子进程加载 seccomp，检查普通及参数高位污染的 AF_UNIX socket 和 socketpair 创建被拒、AF_INET socket 可创建但不连接、unshare 被拒及内核状态。内核销毁临时命名空间时一并销毁规则；不能把这次局部探针结果当成 Next 完整链路、所有 clone flags、真实外联实测或线上安全验收。权限／二进制／库缺失会失败，不改宿主防火墙。探针要求 `/usr/bin`、`/usr/sbin` 的固定工具路径；不满足时停止并由主控审查适配。
