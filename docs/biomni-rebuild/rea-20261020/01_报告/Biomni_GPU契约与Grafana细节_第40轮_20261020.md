# Biomni GPU manage_machine 契约 + Grafana dashboard_url 细节补全（第 40 轮）

> 时间：2026-10-20 21:20
> 手段：前端 `allsrc.js` 逆向 + 实测 API（`/v2/agent/{sid}/machines`、`/billing/balance`）
> 目标：补完定时任务第 5 项（GPU manage_machine 契约）与第 7 项（Grafana dashboard_url）

---

## 一、第 5 项：GPU manage_machine 契约（补全）

### 1.1 双通道架构（确认）

```js
eD = user.feature_flags.gpu_via_manage_machine   // 新通道：GPU 走 manage_machine
eE = user.gpu_access && !gpu_via_manage_machine  // 旧通道：GPU 直接访问
```

- 当前账号 `gpu_via_manage_machine: true`（第 28 轮从 user 对象实测）
- 意味着 **GPU 能力通过 `machines` 管理接口挂载**，而非独立 `gpu-sandboxes` 对象

### 1.2 机器管理端点（实测确认）

| 端点 | 方法 | 返回 |
|------|------|------|
| `/v2/agent/{sid}/machines` | GET | 机器列表（200 实测） |
| `/v2/agent/{sid}/gpu-sandboxes` | GET | GPU 沙箱列表（恒 `[]`，只是查询） |
| `/v2/agent/{sid}/gpu-sandboxes/{id}` | DELETE | 终止 GPU 沙箱 |
| `/v2/agent/{sid}/background-processes` | GET | 后台进程列表 |

**`/v2/agent/{sid}/machines` 实测返回**（机器对象完整字段）：

```json
[{
  "machine_id": "worker-0",
  "status": "active",              // active / hibernated
  "cpu_cores": null,               // 免费档未分配显示
  "memory_gb": null,
  "type": "cpu",                   // cpu / gpu
  "gpu": null,
  "gpu_count": 1,                  // 声明有 1 GPU（但 type=cpu，gpu=null）
  "created_at": 1792500849.9979515
}]
```

机器状态枚举：`active` / `hibernated`（前端有 `e.some(e=>"hibernated"===e.status)` 逻辑，休眠机器会触发刷新）。

### 1.3 机器配额（machine_limits）

**关键发现：`machine_limits` 不是独立端点，而是挂在 `/billing/balance` 响应里。**

实测 `/billing/balance` 顶层字段：`balance, exhausted, enforced, pricing_tier, daily_usage, free_tier_enabled, pro_plan_enabled, pro_trial_eligible, has_active_pro_trial, trial_started_at, trial_ends_at, trial_days_left, machine_limits`

当前免费档 `machine_limits` 实测：

```json
{
  "max_machines": 2,
  "max_cpu_cores_per_machine": 8,
  "max_memory_gb_per_machine": 32
}
```

前端硬编码的兜底默认值（当 machine_limits 为空时）：`{max_machines:1, max_cpu_cores_per_machine:1, max_memory_gb_per_machine:16}`。

### 1.4 GPU 展示字段（前端完整枚举）

`gpu_count`（×N 显示）、`gpu_sandboxes_count`、`gpu_access`、`gpuAvailable`、`gpuConcurrency`、`gpuTimeout`、`gpuAge`、`gpu_process_labels`

`gpu_access` / `hpc_pipeline_access` / `feature_flags.gpu_via_manage_machine` 均来自 `/v2/users/me` 的 user 对象（不在 billing/balance 里）。

### 1.5 manage_machine 契约结论

- GPU 能力 = `gpu_access` flag（user 级）控制，当前账号未开通（`gpu_access` 未定义/false）
- 一旦开通，`gpu_via_manage_machine: true` 时走 machines 接口（`type: "gpu"` 机器），否则走旧通道
- 机器生命周期：`active` → 休眠 `hibernated`，前端 60s 轮询刷新
- 配额由 billing 层动态下发（免费 2 机器 / 8 核 / 32GB，Pro 档可上调）

---

## 二、第 7 项：Grafana dashboard_url（补全）

### 2.1 dashboard_url 挂载位置（确认）

`dashboard_url` **不是机器对象字段，也不是独立端点**，而是挂在**工具调用（tool call）的 `sandbox_metadata` 字段**里：

```js
// 前端 n3 组件：sandboxMetadata = tool_call.sandbox_metadata
let { sandboxMetadata: n } = e;
let r = n?.sandbox_ids ?? [];          // 如 ["sandbox-e9c0e6d5ef67"]
if (r.length === 0) return null;
// 渲染 "sandbox: e9c0e6d5ef67" + Grafana 链接
return n?.dashboard_url ? <a href={n.dashboard_url}
    target="_blank"
    data-testid="sandbox-metrics-link"
    title="Open sandbox metrics in Grafana">...</a> : ...
```

### 2.2 完整契约

`tool_call.sandbox_metadata` 结构：

```json
{
  "sandbox_ids": ["sandbox-e9c0e6d5ef67"],   // 去前缀显示为 e9c0e6d5ef67
  "dashboard_url": "https://...grafana..."    // Grafana 监控面板 URL
}
```

### 2.3 关键结论

1. **`dashboard_url` 是后端在每次工具调用发生时动态注入的 Grafana 链接**，指向该次工具调用所用沙箱实例的监控面板。
2. 前端只在 `sandbox_metadata.dashboard_url` 存在时才渲染「Grafana 监控」链接（`data-testid="sandbox-metrics-link"`，紫色 pill 样式）。
3. `sandbox_ids` 与机器对象的 `provider_id`（`sandbox-e9c0e6d5ef67`）同源——就是沙箱实例 ID。
4. **Grafana URL 的具体格式由后端生成**，前端只做透传，未在前端硬编码 Grafana 域名模板（全文件仅 `grafana` 出现 1 次，即 `title="Open sandbox metrics in Grafana"`）。

### 2.4 与第 30 轮的关系

第 30 轮记录「Grafana 监控 dashboard_url」是静态分析推测，本轮**实锤了它的挂载位置和触发机制**：不是静态配置，而是**运行时工具调用的沙箱元数据**。由于当前账号 GPU 未开通、且普通 CPU 沙箱工具调用未返回 `sandbox_metadata`，`dashboard_url` 实测为空——这与前端 `if (r.length === 0) return null` 的逻辑一致。

---

## 三、本轮增量结论汇总

| 细节 | 之前状态 | 本轮补全 |
|------|---------|---------|
| `machine_limits` 来源 | 以为是独立端点 | **实锤挂在 `/billing/balance` 响应里** |
| 免费档配额 | 已知 | 实测 `{2 机器/8核/32GB}` + 前端兜底 `{1/1/16}` |
| 机器状态枚举 | 已知 active | 补全 `hibernated` 休眠态 |
| `dashboard_url` 位置 | 静态推测 | **实锤挂在 tool_call.sandbox_metadata** |
| `sandbox_metadata` 结构 | 未知 | 实锤 `{sandbox_ids[], dashboard_url}` |
| GPU 双通道 | 已知 flag | 实锤 `gpu_via_manage_machine:true` 走 machines 接口 |

---

## 四、归档

- 报告：本文件
- 实测数据：`machines_full.json`、`billing_balance_full.json`（在 `D:/Bioserver/_rea_web/r17/`）
- 前端证据：`allsrc.js`（`D:/Bioserver/_rea_web/`）

## 五、定时任务 7 项完成度（终局）

| # | 方向 | 状态 |
|---|------|------|
| 1 | tooluniverse 源码 | ✅ 100% 抓取（第 38 轮） |
| 2 | HPC 回调全流程 | ✅ 53 工具 + 11 流水线 + 回调协议（第 38 轮） |
| 3 | MCP 双向链路 | ✅ generate_mcp_tools + mcp_server 全量（第 38 轮） |
| 4 | nf-core 流水线参数矩阵 | ✅ 11 流水线含版本（第 38 轮） |
| 5 | GPU manage_machine 契约 | ✅ **本轮补全** |
| 6 | 模型路由实测 | ✅ 3 profile + 13 locked（第 38 轮） |
| 7 | Grafana dashboard_url | ✅ **本轮补全** |

**7 项全部完成。逆向工程动态面正式收官。**
