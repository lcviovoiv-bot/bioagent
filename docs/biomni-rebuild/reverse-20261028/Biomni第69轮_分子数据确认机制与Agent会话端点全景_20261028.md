# Biomni 第69轮：分子数据确认机制与 Agent 会话端点全景

> 时间：2026-10-28
> 登录态：session_id=`bOATABbkzT6vp0QuAdsOcsc9vvx1Yd-SBnf3aur1eFo`

---

## 一、核心成果：分子数据确认机制 schema 完整还原

通过 POST 探测 `/v2/agent/{id}/molecular-data-confirmation` 端点，利用 422 校验错误**完整还原了分子数据确认机制**——这是 `is_molecular_code_screen_enabled` 功能的核心。

### 1.1 端点行为链条

| 探测 | 结果 | 泄露信息 |
|------|------|---------|
| GET（无 body） | 405 Method Not Allowed | 端点真实存在 |
| POST `{}` | 422 missing | 需要 `confirmation_message_id` + `decision` 两个字段 |
| POST 非法 decision | 422 enum | decision 枚举值泄露 |
| POST 合法值 | 404 Session not found | schema 通过，需真实 session |

### 1.2 完整 schema

```json
{
  "confirmation_message_id": "<string, 必填>",   // 确认消息的 ID
  "decision": "<enum, 必填>"                     // 四选一
}
```

`decision` 枚举值（完整泄露）：

```
'proprietary'      → 专有数据
'non_proprietary'  → 非专有数据
'confidential'     → 机密数据
'non_confidential' → 非机密数据
```

### 1.3 机制解读

这是**分子数据合规确认流程**：当用户上传或生成分子数据时，系统要求用户声明数据的两维属性：
- **专有性（proprietary/non-proprietary）**：数据是否为自有专有
- **机密性（confidential/non-confidential）**：数据是否涉及机密

**关键洞察**：`decision` 字段是**单枚举四选一**，而非两个独立布尔值，说明这是一个**组合决策**（专有+机密被合并为一个决策点）。该机制对应 `/v2/flags` 中的 `is_molecular_code_screen_enabled=False`——**当前账户未启用分子代码屏幕**，但端点已部署（backend 就绪，仅 feature flag 关闭）。

---

## 二、Agent 会话端点全景（405/404 行为分类）

通过系统性的 GET/POST 探测，将 `/v2/agent/{id}/*` 端点按行为分为三类：

### 2.1 真实存在、需真实 session（返回 "Session xxx not found"）

| 端点 | 方法 | 用途 |
|------|------|------|
| `molecular-data-confirmation` | POST | 分子数据确认 |
| `review` | POST | 审查 |
| `cancel` | POST | 取消 |
| `force-cancel` | POST | 强制取消 |
| `detached-runs/cancel` | POST | 分离运行取消 |
| `hpc-pipelines` | GET/POST | HPC 流水线列表 |
| `hpc-jobs` | GET/POST | HPC 作业 |
| `hpc-limits` | GET/POST | HPC 限额 |
| `machines` | GET/POST | 机器列表 |
| `machine-packages` | GET/POST | 机器包 |
| `messages` | GET/POST | 消息 |
| `background-processes` | GET/POST | 后台进程 |
| `send` | POST | 发送消息 |
| `skill` | POST | skill 触发 |

### 2.2 特殊端点：`gpu-sandboxes`（GET 返回 200 空数组）

**关键发现**：`/v2/agent/{id}/gpu-sandboxes` GET 返回 **200 `[]`**（空数组），**不需要真实 session**。这印证了：
- 账户 `gpu_access=False` → 无 GPU 沙箱
- 该端点与 `/v2/flags` 的 `gpu_access` 门控直接关联

### 2.3 完全不存在的端点（404 "Not Found"）

`agent`、`agents`、`agent/skills`、`agent/config`、`agent/tools`、`agent/models`、`agent/runtime`、`agent/profiles`、`agent/capabilities` 等——**agent 只能经 `/v2/agent/{session}` 创建/恢复**，无列表端点。

---

## 三、会话执行入口测绘结论

本轮系统探测了 50+ 个会话/执行相关端点，全部确认：

1. **无顶层会话端点**：`/v2/chat`、`/v2/messages`、`/v2/sessions`、`/v2/conversations`、`/v2/completions` 等全部 404。
2. **执行入口唯一**：`/v2/agent/{session_id}`，其中 session_id 是**真实 agent 会话的 UUID**（非 user_id、非登录 session_id）。
3. **skill 触发端点** `/v2/agent/{id}/skill` 存在但需真实 session，说明**能力卡片的执行确实经 agent 会话内触发 skill**。
4. **分子数据确认**是唯一一个能通过 422 泄露完整 schema 的端点，是当前最深的价值点。

---

## 四、端点面增量测绘汇总（本轮新增）

### 4.1 真实端点（405 → 有 schema）

| 端点 | 真实方法 |
|------|---------|
| `/v2/agent/{id}/molecular-data-confirmation` | POST |
| `/v2/agent/{id}/review` | POST |
| `/v2/agent/{id}/cancel` | POST |
| `/v2/agent/{id}/force-cancel` | POST |
| `/v2/agent/{id}/detached-runs/cancel` | POST |
| `/v2/agent/{id}/hpc-pipelines` | GET |
| `/v2/agent/{id}/hpc-jobs` | GET |
| `/v2/agent/{id}/hpc-limits` | GET |
| `/v2/agent/{id}/machines` | GET |
| `/v2/agent/{id}/machine-packages` | GET |
| `/v2/agent/{id}/messages` | GET |
| `/v2/agent/{id}/background-processes` | GET |
| `/v2/agent/{id}/send` | POST |
| `/v2/agent/{id}/skill` | POST |

### 4.2 无需 session 的端点

| 端点 | 结果 |
|------|------|
| `/v2/agent/{id}/gpu-sandboxes` | 200 `[]`（空，因 gpu_access=False） |

---

## 五、本轮新增结论汇总

1. **分子数据确认机制完整还原**：`decision` 四选一枚举（proprietary/non_proprietary/confidential/non_confidential），是 `is_molecular_code_screen_enabled` 的核心。
2. **分子代码屏幕功能已部署但未启用**：后端端点就绪，仅 feature flag 关闭（`is_molecular_code_screen_enabled=False`）。
3. **Agent 端点全景分类**：14 个真实端点（405/404-session-not-found）+ 1 个无需 session 端点（gpu-sandboxes）。
4. **GPU 沙箱与 gpu_access 门控直接关联**：`gpu-sandboxes` 返回空数组印证 `gpu_access=False`。
5. **执行入口唯一**：所有会话执行经 `/v2/agent/{session_id}`，无顶层会话端点。
6. **422 校验错误是 schema 泄露的关键向量**：通过构造非法请求，可还原后端 Pydantic schema。

---

*数据来源：本轮 GET/POST 探测，原始响应见 `E:/ResDomain/_tmp/r69/`（r69_post1~6、r69_confirm、r69_gpu 等）*
