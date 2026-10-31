# 自管 A1 执行节点：实际基础验证与部署边界

用户要求自行搭建缺失设施。我们可在有合法管理员入口的自管 Linux 节点创建资源委派，不能在天河普通账号内自行增加宿主权限。若 A1 迁出天河而保留天河数据/计算角色，属于明确的架构调整，不再宣称完整 A1 全部运行在天河。

## 已实际创建并验证的基础

在现有自管云主机上，使用已安装的 Python/systemd，无新软件下载、无购买、无模型请求：

- 创建独立 transient unit `biogenius-a1-foundation-check-20261031.service`，DynamicUser=yes、Delegate=yes、MemoryMax=128M、CPUQuota=25%、TasksMax=16、RuntimeMaxSec=20。
- 非 root 动态用户在其**专属委派树**内创建 manager/payload 子组，将自身放入 manager，再为 payload 开启 cpu/memory/pids。
- 实际写入并读回：cpu.max=`25000 100000`，memory.max=`67108864`，memory.swap.max=`0`，pids.max=`8`。
- payload 的 cgroup.kill 存在，cgroup.events 显示 populated0。未运行任何 payload，故不构成压力、OOM、逃逸后代终止或完整 A1 验收。
- 已删除自己创建的两个子组，退出后 systemd 单元 inactive、专属 cgroup 不存在。生产应用和 broker 仍 active。未改动生产 unit、共享控制器、系统网络或启用标志。

这证明“自管节点上自己建立委派资源环境”可行，**不证明生产 A1 已部署完成**。

## 已有资源的实际限制

可管理云主机为 x86_64、2核、约2GB RAM，根盘40GB已用93%、仅剩约2.7GB。现有业务、broker和VPN已占用该主机。不能把额外生产科研执行器挤到这台机器上，也不能自动删除现有镜像/缓存腾空间。`bioserver` 当前 SSH 超时，不能把它计为可用资源。

原生 ARM64 生产仍需要一台自管 ARM64 节点及其管理员入口；不能把 x86 模拟或云端 x86 科学结果冒充天河原生 ARM64验收。没有创建或购买新主机，也没有安装虚拟化软件。

## 新节点的明确交付顺序

1. 独立节点与发行版/架构清单，cgroup v2 cpu/memory/pids 和 cgroup.kill，批准且持久的运维入口。先隔离现有业务，再确定容量、并发和资源预算。
2. 私有版本目录、锁定 Python/Biomni/ARM64构建依赖和源码哈希；不自动下载未批准的数据湖。
3. 专用非root Worker 与逐运行资源树；同一运行的 controller、payload和全部子孙均纳入限制。保留生成代码无网络、只读输入、不可见凭据等边界。
4. 固定目标的受控 broker 通道。现有云端 VPN/SSH 通道连接 ln2；csns-th 可能进入 ln3，不应混用。通道存活不等于新协议已批准或验收；不部署任意目的地代理。
5. 真实限制压力、文件/网络/凭据拒绝、整树终止、签发/验签/撤权、usage与平台成本账本、未知结果恢复、生产科研 E2E和回滚。
6. 只有同一候选版本的全部门禁通过，才允许启用 A1。当前 productionEnabled=false。

模型成本仍按现行决策由平台承担，不新增用户或组织扣款。自管节点不能替代尚未完成的签名/结算/E2E证据。新云资源的账号授权、购买与具体费用需在资源方案可审核后办理；本次没有作出任何付费承诺。
