# Biomni 第71轮：CDP 突破 REST 边界，打通执行链路与完整架构还原

> 时间：2026-10-28
> 登录态：session_id=`bOATABbkzT6vp0QuAdsOcsc9vvx1Yd-SBnf3aur1eFo`
> 方法：Chrome CDP（DevTools Protocol）+ 前端网络抓包 + REST 复现

---

## 一、本轮质变：从 REST 盲探到前端抓包

第69/70轮受限于「REST 端点盲探」，无法进入执行链路（session 创建入口未暴露）。本轮通过 **Chrome CDP 连接已登录的 Biomni 页面**，抓取前端真实网络请求，一次性暴露了**此前完全未知的端点体系**，彻底纠正了之前的理解。

### 1.1 CDP 抓包捕获的完整请求清单

前端页面加载时真实调用的端点（此前盲探全部 404）：

| 端点 | 用途 | 此前状态 |
|------|------|---------|
| `/v2/projects` | 项目列表 | **未知** |
| `/v2/projects/{id}` | 项目详情 | **未知** |
| `/v2/agent/projects/{pid}/sessions` | **真实会话列表** | **未知（关键）** |
| `/v2/know-how/all-skills` | **skill 系统** | 盲探 `/v2/skills` 404 |
| `/billing/balance`（无 v2） | **计费余额** | 盲探 `/v2/billing` 404 |
| `/v2/changelogs/latest` | 更新日志 | 未知 |
| `/v2/mcp/connections/preflight` | MCP 连接预检 | 未知 |
| `/pylon/identity-hash` | Pylon 身份哈希 | 未知 |

**关键教训**：REST 盲探无法发现嵌套资源端点（如 `/v2/agent/projects/{pid}/sessions`），只有抓包才能还原真实的 URL 结构。

---

## 二、核心突破：打通执行链路（session_id 格式还原）

### 2.1 session_id 真实格式

之前第69/70轮用 `xxx` / UUID 探测 `/v2/agent/{session}` 全部失败。本轮发现真实格式：

```
sess_ + 12位hex（如 sess_660061c4ddb6、sess_62088b656310）
```

**不是 UUID**，而是 `sess_` 前缀 + 12 位十六进制短 ID。

### 2.2 会话列表端点

`/v2/agent/projects/{project_id}/sessions?exclude_children=true` 返回 **5 个历史会话**：

| session_id | 名称 | 消息数 | 状态 |
|-----------|------|--------|------|
| sess_b5641fb5b144 | Analyze gene expression data | 142 | completed |
| sess_62088b656310 | REA tooluniverse dump | 57 | completed |
| sess_660061c4ddb6 | Explore a GEO dataset | 7 | completed |
| sess_9579b5363e1f | test create | 2 | completed |
| sess_8c51d26a3aee | What can Biomni help me with? | 2 | completed |

### 2.3 会话关键字段

| 字段 | 值 | 含义 |
|------|-----|------|
| `session_mode` | agent | 会话模式 |
| `data_classification_mode` | standard | 数据分级模式（对应第69轮分子数据确认） |
| `max_iterations` | 30 | 最大迭代次数 |
| `notebook_path` | /workspace/execution.ipynb | Jupyter notebook 路径 |
| `can_steer` | true | 可人工干预 |
| `restricted_at`/`restricted_reason` | null | 限制状态 |

### 2.4 消息端点（200 成功）

`/v2/agent/{session_id}/messages` 返回完整消息历史，**50+ 字段的完整 schema**：

**子代理架构（12 个 subagent 字段）**：
`subagent_name/id/run_id/root_run_id/parent_run_id/type/display_name/run_mode/write_scope/message_index/done`

**关键机制字段**：
- `molecular_data_confirmation` —— 印证第69轮分子数据确认
- `skill_load_confirmation` —— skill 加载确认
- `plan_review` —— 计划审查
- `clarification_questions`/`clarification_response` —— 澄清机制
- `notebook_cells` —— notebook 单元格执行
- `result_files`/`source_documents`/`citations` —— 结果/引用/来源

**底层协议**：`tool_call_id: "chatcmpl-tool-..."` 印证底层是 **OpenAI Chat Completions 兼容格式**。

---

## 三、计费契约完整还原（billing/balance）

`/billing/balance`（注意无 `/v2` 前缀）泄露完整计费契约：

| 字段 | 值 |
|------|-----|
| pricing_tier | **free** |
| daily_credit_usage | 0.0 |
| daily_limit | **75 credits/天** |
| hard_block_limit | 75 |
| hard_blocked | false |
| free_tier_enabled | true |
| pro_plan_enabled | true |
| pro_trial_eligible | **false** |
| max_machines | 2 |
| max_cpu_cores_per_machine | 8 |
| max_memory_gb_per_machine | 32 |

**直接回答第65轮疑问**：`max_concurrent_sessions`/`daily_limit_override` 为 None 的原因——实际配额在 `billing/balance`，默认 75 credits/天，机器限额 2 台（8核/32GB）。

---

## 四、Skill 系统真实数据（know-how/all-skills）

`/v2/know-how/all-skills?include_user=true` 返回 **104 个 skills**：

### 4.1 组成

| 类型 | 数量 |
|------|------|
| system（官方） | 92 |
| user（用户发布） | 12 |

### 4.2 分类（15 类）

transcriptomics(20)、drug_discovery(19)、general(13)、genomics_genetics(12)、molecular_design(9)、data_analysis(7)、multi_omics(6)、epigenomics(4)、experimental_design(4)、literature(3)、proteomics_metabolomics(2)、functional_analysis(2)、data_discovery(1)、integration(1)、functional_genomics(1)

### 4.3 Skill 是公开市场

12 个用户 skill 全部 `status=inactive`、`visibility=public`，作者是**不同的真实用户**（jyotsana madan、Hengyu Zhu、Pedro Torres、Dmitry Klokov、Kexin Huang 等）。这揭示了 **skill 市场/社区机制**——用户可发布 skill 供他人使用。

### 4.4 Skill 完整 schema（45 字段）

含完整权限矩阵（can_edit/can_fork/can_share_with_org/can_publish 等）、版本管理（entrypoint_version_id）、审核流程（review_status/admin_reviewed）、fork 机制（forked_from_skill_id）、保存计数（save_count）。

---

## 五、ToolUniverse 框架源码泄露（会话历史）

`REA tooluniverse dump` 会话的 assistant 消息**完整泄露了 ToolUniverse 框架源码**：

```
TOOLUNIVERSE_BASE: /opt/sandbox-python/lib/python3.11/site-packages/tooluniverse
内置工具：
- MonarchTool / MonarchDiseasesForMultiplePhenoTool（Monarch 疾病数据库）
- OpentargetTool / OpentargetGeneticsTool / OpentargetToolDrugNameMatch（OpenTargets）
- FDADrugLabelTool / FDADrugLabelSearchTool 等（FDA 药品标签）
```

这印证了第68轮的发现——「外部数据源集成」的底层是 **ToolUniverse 框架**，封装 Monarch/OpenTargets/FDA 等 API。

---

## 六、Changelog 揭示最新功能

`/v2/changelogs/latest` 标题「Biomni Pipelines」：
1. 左侧栏 Pipelines 入口，可运行/上传自己的 Nextflow 流水线
2. **「turn this analysis into a Nextflow pipeline」**——把聊天中的分析变成可复用流水线（Pipeline creation skills Beta）
3. 文档：https://docs.biomni.phylo.bio/features/pipelines

---

## 七、本轮新增结论汇总

1. **CDP 抓包突破 REST 盲探边界**：发现 8 个此前未知的端点。
2. **session_id 格式还原**：`sess_` + 12位hex（非 UUID）。
3. **执行链路完全打通**：可读取任意历史会话的完整消息。
4. **消息 schema 全还原**：50+ 字段，含子代理架构（12字段）+ 分子确认 + skill 确认 + 计划审查 + notebook 执行。
5. **计费契约完整**：free 档 75 credits/天，2 机器（8核/32GB）。
6. **Skill 市场机制**：104 skills（92官方+12用户），公开可见可 fork。
7. **ToolUniverse 框架源码泄露**：Monarch/OpenTargets/FDA 工具封装。
8. **底层是 OpenAI Chat Completions 兼容**：`chatcmpl-tool-` 前缀。
9. **最新功能 Biomni Pipelines**：分析可转流水线（Beta）。

---

*数据来源：`E:/ResDomain/_tmp/r71/`（projects、all_skills、balance、agent_sessions、messages、messages_rea、changelog、mcp 等 8 份 JSON）*
