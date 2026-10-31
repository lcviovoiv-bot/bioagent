# 天河生产 A1：当前阻塞与验收契约

候选基线：`c34cb44e0ea82cf8ed7b9ac3f6135dd44d61a0ff`。本轮只增加只读探针、限时 Slurm 检查作业和测试；不启动 Worker、不签发 receipt、不改生产标志。历史云端 x86 科学验收不能代替天河 ARM64 生产验收。

## 2026-10-31 实时核查

- `ssh -o BatchMode=yes -o ConnectTimeout=15 csns-th` 连接 `25.8.100.23:22` 超时，尚未取得本轮登录节点或计算节点证据。
- 本机深信服 SSL VPN/aTrust 网卡均显示 Disconnected。已请求恢复现有 VPN 或提供现有 SSH 跳板别名，没有索取或读取密码。
- 当前 main 已包含 KMS/WIF receipt 和模型对话配置改动，不能沿用暂停分支的旧实现作生产基线。旧 V51 未提交改动保持原样。
- 现行模型成本策略是平台承担，保留原有产品收费，不新增用户钱包或组织扣款。真实 usage、unknown 保留和平台成本归属仍须验收。
- 当前 sandbox/backend 需要可委派 cgroup v2、cpu/memory/pids、整树终止接口及 bwrap。Slurm allocation 或 rlimit 不能直接替代这些证明；固定工具的 empty-proc 选项不能用于完整 A1。

## 首个计算节点检查

只使用已经安装的 Python，允许旧 Python 输出缺少 3.11 的诊断，不在登录节点安装或启动服务。运维需选择账号实际允许的 partition/account；脚本不猜测队列。

```sh
export A1_PREFLIGHT_PYTHON=/absolute/path/to/existing/python
export A1_PREFLIGHT_REPO=/absolute/path/to/candidate
# 仅在确实存在时配置委派目录；禁止把共享 cgroup 根当作委派目录。
export A1_PREFLIGHT_CGROUP_ROOT=/absolute/path/to/delegated/subtree
export A1_PREFLIGHT_GATEWAY_HEALTH_URL=https://approved-broker.example/health
sbatch --partition=SITE_PARTITION scripts/biomni-audit/tianhe-a1-preflight.slurm
```

探针不读取凭据或环境转储、不发送模型请求、不写 cgroup、不修改网络。HTTPS 探测禁代理和重定向，不输出响应内容；401 只代表 TLS/网络可达，不代表 broker 已鉴权。Slurm 输出使用 umask077；作业最多1CPU/256MiB/2分钟。输出 `capabilityPreflightPassed` 仅描述静态候选条件，`executionVerified` 与 `productionEnabled` 始终为 false。该脚本不是生产 Worker。

## 生产验收顺序（不得提前启用）

1. ARM64 Python3.11+：固定解释器构建/ABI，取得全部 A1 依赖的 ARM64 构建锁、包哈希与来源，隔离安装到私有版本目录。`requirements-reviewed.txt` 只有固定工具依赖，不能当成完整 A1 锁。验证 Biomni 源码锁与候选提交；禁止自动下载未声明 data lake。
2. Slurm Worker：仅计算节点启动，绑定 allocation/job/step/候选 SHA/单任务身份。记录资源请求和实际内核读数；登录节点只提交、查询，不能承担生成代码执行。
3. 隔离压力：真实 CPU、内存 OOM、pids、超时、输出上限、取消及 setsid 逃逸后代；每个终态须证明整树清理。实测输入/运行时只读、宿主文件和凭据不可读、代码网络被拒绝。若无委派，先设计并验证 Slurm 整作业终止的独立后端，不能关闭现有门禁凑通。
4. 网络：从实际计算节点验证 controller→批准 broker/gateway 的受限鉴权通道；生成代码保持无网络。不得把模型 key 复制进 Worker 或用户代码环境。
5. receipt：真实注册、KMS 验签、run/revision/inputHash/job/candidate/rate/budget 绑定、重放冲突、撤权、跨任务越权拒绝。伪 receipt 或示例模板不能算通过。
6. usage/结算：发送前持久化预留，真实供应商 usage 与批准费率对账并记录平台成本；超时/缺失 usage 保持 unknown，不以零结算，不追加扣用户钱包或组织余额。
7. 同一候选 SHA 的生产 E2E：认证用户→批准真实输入→Slurm Worker→官方 A1→真实模型→隔离科研执行→哈希匹配产物→receipt/usage/平台结算，单次计数可审计。科学标准不因 ARM/x86 差异而放宽。
8. 回滚演练：先停止新任务接纳，处理已在途任务的取消/整树清理及平台成本未知项，撤权旧 receipt/capability，再切回已签旧版本。不得删除成本账本、输入或验收记录，不得为回滚而重置共享 Slurm/网络/存储。

仅在上述全部真实证据审查通过后才允许显式启用，并记录生效配置、提交、节点和时间。当前结论：**生产 A1 未启用；天河实测未开始。**

## 本地检查

`python -B -m unittest discover -s tests -p test_tianhe_a1_preflight.py -v` 最终5/5通过。首次检查发现 Windows 没有 os.getuid 的分支错误，已修复并重跑。这些测试只验证探针的拒绝行为，不证明 Linux 隔离、ARM 依赖、真实网络、receipt 或生产 E2E。
