# Biomni 第63轮深挖：模型家族×禁用清单交叉 + egress 部署级开关实测

> 日期：2026-10-28
> 登录态：`session_id` 仍有效（HTTP 200）
> 数据源：本地归档 evidence.json（32 模型家族）+ 实时 `/v2/agent/model-profiles`（121 disabled_models）+ `/v2/flags`（26 项）+ PUT 实测
> 性质：本轮为「数据交叉验证 + 边界实测」型深挖

---

## 一、核心结论（本轮 3 个增量）

### 1. 模型家族 × 禁用清单交叉（关键发现：gpt-6-astra 基座可访问）

家族目录（31 个去重模型）与实时 `disabled_models`（121 个）交叉：

- **24 个被 region 禁用**：claude 全系 10 + gpt 14，全部 "unavailable in your region"
- **7 个未被禁用**：deepseek 2 + gemini 4 + **gpt-6-astra（基座版）**

**关键洞察——`gpt-6-astra` 基座版未被禁用，但其变体（`-max`/`-medium`/`-high-ultrafast`）全部被禁用**：

| gpt-6-astra 家族 | 禁用状态 |
|---|---|
| `gpt-6-astra`（基座）| ✅ **可访问**（这也是它出现在第58轮 locked 模型里的原因）|
| `gpt-6-astra-max` | ❌ region 禁用 |
| `gpt-6-astra-medium` | ❌ region 禁用 |
| `gpt-6-astra-high-ultrafast` | ❌ region 禁用 |

**gemini（4）+ deepseek（2）完全不在 disabled 列表**：说明平台对 Gemini/DeepSeek **尚未实施 region 限制**（Google/DeepSeek 在中国地区可用性策略不同于 OpenAI/Anthropic）。

### 2. disabled_models 121 个的完整结构（比第58轮更精确）

| 前缀 | 数量 | 含义 |
|---|---|---|
| claude | 51 | Anthropic 直接接入 |
| bedrock | 33 | **AWS Bedrock 接入**（bedrock/claude-*、bedrock/gpt-*）|
| gpt | 25 | OpenAI 直接接入 |
| custom | 12 | **自定义接入**（custom:claude-*、custom:gpt-*）|

**effort 变体后缀统计**（揭示平台模型命名体系）：`-high` 21 + `-max` 20 + `-1m` 20 + `-medium` 6 + `-ultrafast` 2 + `-low` 2 = 71 个变体。

→ 结论：平台的 121 个禁用模型 = **4 个厂商（Claude/GPT）+ 3 种接入方式（直连/Bedrock/custom）** × **6 种 effort 变体**（high/max/1m/medium/ultrafast/low）的笛卡尔展开。

### 3. egress 白名单实测：修正第30轮静态契约（部署级开关优先于权限校验）

PUT `/v2/organizations/{org_id}` 配置 egress，实测返回：

```json
{"detail":"Egress allowlist is not enabled in this deployment (sandbox_egress_filter_enabled=False).","status_code":400}
```

**修正第30轮静态契约**：第30轮记录的是 `403 "Admin or owner role required"`，但实测是 **400 "not enabled in this deployment"**。真实校验顺序是：

1. **先查部署级开关 `sandbox_egress_filter_enabled`**（整个部署实例的功能开关，非 per-user）→ 当前 False → 直接 400，**根本不走到权限校验**
2. 只有部署级开关 = True 时，才会走到第30轮记录的 403 "Admin or owner role required"

**关键事实**：
- `sandbox_egress_filter_enabled` **不在实时 `/v2/flags`（26 项用户级）里**——它是**部署级配置**，不是 per-user flag。
- 空 `settings:{}` 返回 `400 "No fields to update"`——PUT 需要至少一个可更新字段。

### 4. 附带：26 个实时 flags 里的新功能开关（此前未完整记录）

实时 `/v2/flags` 26 项里，有几个此前总结没完整列出的功能开关：

- `enable-safeguard-review`（安全审查）
- `enable-general-subagents`（通用子代理）
- `is_molecular_code_screen_enabled`（分子代码筛选）
- `compute-utilization-billing` / `compute-utilization-collection`（计算用量计费/采集）
- `credit-queue-removal`（信用队列移除）
- `session-search`（会话搜索）
- `nextflow-pipelines`（Nextflow 流水线开关）
- `prepaid-credits`（预付费信用，呼应第8轮计费 404）
- `is_internal_org`（内部组织标记）
- `is_public_api_org_enabled`（公开 API 组织）

---

## 二、本轮 vs 前几轮关系

- 第62轮：挖出 32 模型家族 + egress 契约（静态）。
- **第63轮（本轮）**：① 家族×禁用交叉（gpt-6-astra 基座可访问 + Gemini/DeepSeek 未受限）；② disabled 结构精确拆解（4 厂商×3 接入×6 effort）；③ **egress 实测修正**（部署级开关优先于权限，400 非 403）。

---

## 三、证据落盘

- 本地归档：`evidence.json`（families 32 模型）
- 实时快照：`_tmp/r58/model_profiles_live.json`（disabled_models 121）
- 实时快照：`_tmp/r58/flags_live.json`（26 flags）
- PUT 实测：`request_id: edd8c3fa-f090-49c8-aaa2-b565ea5695d7`

---

## 四、下一步（第64轮候选）

1. **`phylo-dev-model` 溯源**：evidence.json 里的 `dev_model: "phylo-dev-model"` 是否在实时 model-profiles 出现（平台自研模型的真实身份）。
2. **`enable-general-subagents` / `enable-safeguard-review` 深挖**：这两个新功能开关背后的端点面（subagents 子代理架构、safeguard 安全审查机制）。
3. **`nextflow-pipelines` flag 与 10 流水线的关系**：该 flag 控制流水线能力的开关状态。
4. **GPU 通道实测**：`gpu_via_manage_machine` vs `legacy_direct_access`（evidence.json 的双通道契约），验证当前账户 gpu_access=false 的具体表现。
