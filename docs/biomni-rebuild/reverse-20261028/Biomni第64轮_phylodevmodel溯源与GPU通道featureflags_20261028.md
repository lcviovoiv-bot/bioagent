# Biomni 第64轮深挖：phylo-dev-model 溯源 + GPU 双通道实测 + feature_flags 泄底

> 日期：2026-10-28
> 登录态：`session_id` 仍有效（HTTP 200）
> 数据源：前端 bundle 反编译（dig10.out / allsrc.js）+ 实时 `/v2/agent/model-profiles` + `/v2/users/me`
> 性质：本轮为「溯源 + 实测」型深挖，修正了第63轮的一个结论

---

## 一、核心结论（本轮 3 个增量）

### 1. `phylo-dev-model` 溯源：纯前端硬编码 fallback 常量，不经 API 下发

前端 bundle 反编译（dig10.out 第653行）给出 `phylo-dev-model` 的完整代码上下文：

```js
em = "fireworks/glm-5p3"            // 前端默认模型常量
ep = "phylo-dev-model"               // dev_model 常量（平台开发/私有模型）
eh = "__no_model_override__"         // 无覆盖时的哨兵值
ev = /:(?:effort|speed)-[^:]+/g      // override 正则（effort/speed 变体）
eg = {standard:"Standard", fast:"Fast", premium:"Max"}          // profile 标签
eb = {standard:"Everyday tasks, least quota", ...}               // profile desc
```

**实测验证**：实时 `/v2/agent/model-profiles`（带/不带 `?existing_session=true` 参数）**都不返回** `dev_model`、`phylo-dev-model`、`default_model`（全为 null/缺失）。

**结论**：`phylo-dev-model` 是**前端硬编码的 fallback 常量**，用于 API 无响应时兜底。真实模型路由完全由后端 `standard-profile-model` flag（`fireworks/glm-5p3-flash-high`）决定，前端常量只是兜底。`phylo-dev-model` 无任何独立后端实体——它是「平台开发/私有模型」的占位标识，尚未有真实模型绑定。

**附带发现新端点参数**：`GET /v2/agent/model-profiles?existing_session=true`（第28轮已记录，本轮实时确认该参数存在但无额外字段返回）。

### 2. GPU 双通道实测：Free 账户 = HPC CPU 可用 + GPU 直连关闭

实时 `users/me` 确认账户 GPU 状态：

| 字段 | 值 | 对应 evidence.json 通道 |
|---|---|---|
| `gpu_access` | **False** | `legacy_direct_access = gpu_access && !gpu_via_manage_machine` → **关闭** |
| `hpc_pipeline_access` | **True** | HPC 流水线（CPU 计算）→ **可用** |

**结论**：Free 账户可跑 HPC 流水线（Nextflow CPU 计算），但**无 GPU 直连权限**（GPU 沙箱、GPU 模型推理均不可用）。这与第62轮账户画像一致，且精确对应 evidence.json 的双通道契约：GPU 通道（`gpu_access`）关闭，HPC 通道（`hpc_pipeline_access`）打开。

### 3. `sandbox_egress_filter_enabled` 定位修正：per-user feature_flag（非部署级）

实时 `users/me.feature_flags` 直接泄底：

```json
{
  "enable_team_workspaces": true,
  "enable_team_sharing": true,
  "enable_task_chat_access_handoff": true,
  "sandbox_egress_filter_enabled": false
}
```

**修正第63轮结论**：`sandbox_egress_filter_enabled` 是 **per-user 的 `feature_flags` 字段**（在 `users/me.feature_flags` 里），**不是**部署级配置，也**不在** `/v2/flags` 端点（那 26 项是全局 feature flag，两者是不同的 flag 体系）。

- 第63轮 PUT egress 返回 400 "not enabled in this deployment (sandbox_egress_filter_enabled=False)" 的根因 = **该用户的 `feature_flags.sandbox_egress_filter_enabled` 为 false**，功能未对该用户启用。
- 这揭示了平台有**两套 flag 体系**：
  1. **全局 feature flags**（`/v2/flags`，26 项，如 `model_region_enforcement`、`standard-profile-model`）
  2. **per-user feature_flags**（`users/me.feature_flags`，4 项，如 `sandbox_egress_filter_enabled`、`enable_team_workspaces`）

### 4. 附带：账户画像补全

`users/me` 完整字段泄底（此前未完整记录）：
- `system_role: member`（但 `orgs[org_id].role: admin`——组织内是 admin，系统级是 member）
- `feature_flags` 4 项（含团队工作区/共享/任务交接开关，**均 true** = 团队功能对 Free 账户也开放，但无团队成员可协作）
- `user_origin: referral`（推荐注册）
- `use_case: "Analyzing gene expression data"`（注册时填的用途）
- `research_areas: ["genomics"]`（研究领域）
- `preferences`: theme=light、notifications_enabled=true、improve_experience_enabled=true
- `max_concurrent_sessions`、`daily_limit_override`、`kyc`、`enterprise_intake`、`data_types` 全空（Free 账户未设置）

---

## 二、本轮 vs 前几轮关系

- 第63轮：家族×禁用交叉 + egress 实测（结论：部署级开关）。
- **第64轮（本轮）**：① phylo-dev-model 溯源（纯前端 fallback）；② GPU 双通道实测（gpu_access=false / hpc_pipeline_access=true）；③ **修正** sandbox_egress_filter_enabled 为 per-user feature_flag（非部署级），并揭示两套 flag 体系。

---

## 三、证据落盘

- 前端 bundle：`_tmp/auth27/.../03_证据数据/dig10.out`（第653行，dev_model 常量）
- 实时：`/v2/users/me`（gpu_access/hpc_pipeline_access/feature_flags/system_role/orgs）
- 实时：`/v2/agent/model-profiles`（无 dev_model 字段实证）

---

## 四、下一步（第65轮候选）

1. **两套 flag 体系全景**：全局 `/v2/flags`（26 项）vs per-user `users/me.feature_flags`（4 项）的语义边界，是否还有其他 flag 端点（如 org 级 feature_flags）。
2. **`enable_general_subagents` 子代理架构**：该 flag 背后的 subagent 端点面（子代理如何创建/调度）。
3. **团队功能实测**：`enable_team_workspaces=true` 但 Free 账户无团队成员，验证团队端点（members/invitations）的真实边界。
4. **`max_concurrent_sessions` 默认值**：该字段空，但实际并发会话限制是多少（通过并发创建 agent 实测）。
