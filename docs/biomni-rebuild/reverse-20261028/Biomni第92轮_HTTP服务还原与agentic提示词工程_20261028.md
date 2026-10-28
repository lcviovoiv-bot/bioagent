# Biomni 第92轮：http_api_server 还原与 agentic prompt 工程分析

## 一、http_api_server.py（MCP 重构去向，最后一个架构组件收官）

### 完整还原（15.5KB，FastAPI 方案）
- **位置**：`tooluniverse/http_api_server.py`，15537 字节，13 函数，7 个 @app 路由，4 处 FastAPI 引用
- **核心设计**：**内省驱动** —— 自动暴露所有 ToolUniverse 类方法 via HTTP，无需 per-tool 包装器生成（这正是 `generate_mcp_tools.py` 被删的原因）

### 关键结论：MCP 方案被完全废弃
| 维度 | 0.2.0（沙箱 pin）| 1.5.7（PyPI 最新）|
|---|---|---|
| 服务端 | `mcp_server.py` + `generate_mcp_tools.py`（FastMCP）| `http_api_server.py`（FastAPI）|
| 生成方式 | 代码生成器 + 硬编码 header | 内省自动发现 |
| 认证 | **无**（裸绑定）| `TOOLUNIVERSE_API_TOKEN` + origin/authority 检查 |
| 绑定 | 0.0.0.0 风格 | **默认 loopback-only**，非 loopback 需 token |

### 安全显著硬化（重要演进）
- 专门的 `server_security` 模块：`enforce_bind_security`、`get_api_token`、`is_loopback_authority`、`is_loopback_host`、`is_loopback_origin`、`token_matches`
- 对比 0.2.0 的 MCP server 无认证绑定，是**重大安全改进**
- 同步 ToolUniverse 方法跑在 `ThreadPoolExecutor`，避免阻塞异步 FastAPI loop

### 最终定论
第83轮发现的 `stateless_http` 不兼容是**上游已彻底放弃的死路**——迁移路径是 FastAPI server，而非 fastmcp pin。这为整个「MCP 断裂」问题画上句号。

## 二、agentic prompt 模板工程分析（3 工具抽样）

### 1. MedicalTermNormalizer（temp 0.0，JSON out）
- 严格输出契约："Return **only** a JSON array" + few-shot（aspirin → ['Aspirin']）+ 空数组 fallback + "no explanations" clamp
- **教科书级低温提取 prompt**

### 2. NoveltySignificanceReviewer（temp 0.2，prose）
- rubric 驱动 reviewer 人设 + 1-5 评分 + 每标准强制 2-3 句理由 + 固定三标准（原创性/贡献/增量vs突破）+ 行动建议
- 输入 `manuscript_text` **全文**——长论文受上下文窗口限制（实用局限）

### 3. HypothesisGenerator（temp 0.8，prose）
- 最宽松模板：人设 + 数量 + 上下文，`hypothesis_format` 显式标记 optional
- 高温匹配创造性任务

### 温度-模板严格对应规律
| 温度 | 模板风格 |
|---|---|
| 0.0（JSON）| 严格契约 + few-shot + clamp |
| 0.2（prose）| rubric + 评分 + 固定结构 |
| 0.8（prose）| 宽松 + 可选参数 |

## 三、发现的缺陷：return_schema 空壳

**所有 3 个抽样工具的 `return_schema` 均为通用空对象** `{"type":"object","description":"Output of the tool execution.","properties":{}}`：

- **声明的输出契约无真实信息**（不管 return_json 是 true 还是 false）
- **实际格式只靠 prompt 文本约束**（且仅对 JSON 工具有效）
- 这意味着 1.5.7 的 return_schema 字段是**未填充的占位**，输出格式校验缺一层结构化保障

## 四、收官意义

- **架构组件审计 100% 完成**：MCP 断裂问题的最终答案（FastAPI 替代）已拿到
- **agentic 层从 schema 到 prompt 工程全部还原**：23 工具的类型/温度/模板/缺陷清晰
- tooluniverse 1.5.7 的完整图景（代码层 + 数据层 + 服务层 + agentic 层）已无死角

## 五、落盘
- 报告：`outputs/Biomni第92轮_HTTP服务还原与agentic提示词工程_20261028.md`
- 脚本：`_tools/send_round92.py`、`send_round92b.py`
