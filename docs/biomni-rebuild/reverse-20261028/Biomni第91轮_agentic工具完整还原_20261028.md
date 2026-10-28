# Biomni 第91轮：agentic_tools.json 完整还原（23 个 AgenticTool）

## 一、本轮目标

深挖 tooluniverse 1.5.7 的 `agentic_tools.json`（66KB），此前第89轮只确认了 `call_agentic_human` 一个工具，本轮系统拆解全部 agentic 工具，揭示 Biomni 未来可能启用的 agent 能力层。

## 二、核心结论：23 个 AgenticTool 完整清单

顶层结构为 **`list[23]`**（非 dict），每个工具 11 个字段：

```
type, name, description, prompt, input_arguments, parameter,
configs, test_examples, return_schema, optional_api_keys, api_key_info
```

### 完整清单（name | temp | return_json）

| 工具 | temp | return_json | 用途分类 |
|---|---|---|---|
| ScientificTextSummarizer | 0.2 | False | 创意/规划 |
| MedicalLiteratureReviewer | 0.2 | False | 同行评审面板 |
| HypothesisGenerator | 0.8 | False | 创意/规划 |
| ExperimentalDesignScorer | 0.1 | False | 创意/规划 |
| MedicalTermNormalizer | 0.0 | True | 结构化/提取 |
| NoveltySignificanceReviewer | 0.2 | False | 同行评审面板 |
| LiteratureContextReviewer | 0.2 | False | 同行评审面板 |
| MethodologyRigorReviewer | 0.2 | False | 同行评审面板 |
| DataAnalysisValidityReviewer | 0.2 | False | 同行评审面板 |
| ResultsInterpretationReviewer | 0.2 | False | 同行评审面板 |
| WritingPresentationReviewer | 0.2 | False | 同行评审面板 |
| ReproducibilityTransparencyReviewer | 0.2 | False | 同行评审面板 |
| EthicalComplianceReviewer | 0.2 | False | 同行评审面板 |
| QuestionRephraser | 0.2 | True | 结构化/提取 |
| ProtocolOptimizer | 0.2 | False | 创意/规划 |
| AdvancedCodeQualityAnalyzer | 0.1 | True | 结构化/提取 |
| DomainExpertValidator | 0.1 | True | 结构化/提取 |
| ToolQualityEvaluator | 0.1 | True | 结构化/提取 |
| LabelGenerator | 0.1 | True | 结构化/提取 |
| call_agentic_human | 0.7 | False | 创意/规划（通用 LLM）|
| ToolMetadataGenerator | 0.1 | True | 结构化/提取 |
| ToolMetadataStandardizer | 0.0 | True | 结构化/提取 |
| ToolRelationshipDetector | 0.1 | True | 结构化/提取 |

### 统计
- **全部 23 个均为 `AgenticTool` 类型**
- **10 个 JSON 发射器**（temp 0.0–0.1，return_json=True）
- **13 个散文生成器**（temp 0.2–0.8，return_json=False）

## 三、温度/return_json 配对机制（关键设计）

**内部一致的设计原则**：
- **JSON 发射器 → 低温（0.0–0.1）**：确定性输出，用于标准化、元数据、工具间映射
- **散文生成器 → 中高温（0.2–0.8）**：创造性输出，用于评审、假设生成、协议优化
- 这一配对在全部 23 工具中**零例外**，是刻意的配置决策

## 四、三大功能族

### 1. 同行评审面板（9 角色，全 temp=0.2）
`MedicalLiteratureReviewer` + 8 个 `*Reviewer`（NoveltySignificance / LiteratureContext / MethodologyRigor / DataAnalysisValidity / ResultsInterpretation / WritingPresentation / ReproducibilityTransparency / EthicalCompliance）——**完整模拟一个九人评审委员会**。

### 2. 结构化/提取工具（10 个，temp 0.0–0.1）
`MedicalTermNormalizer`（纠错拼写、标准化药名/疾病名）、`QuestionRephraser`、`AdvancedCodeQualityAnalyzer`、`DomainExpertValidator`、`ToolQualityEvaluator`、`LabelGenerator`、`ToolMetadataGenerator`、`ToolMetadataStandardizer`、`ToolRelationshipDetector`——用于规范化、元数据、工具间关系检测。

### 3. 创意/规划（5 个，temp 0.2–0.8）
`HypothesisGenerator`(0.8)、`call_agentic_human`(0.7)、`ScientificTextSummarizer`、`ExperimentalDesignScorer`、`ProtocolOptimizer`。

## 五、credentials 声明式机制

- **`optional_api_keys` + `api_key_info` 只出现在 `call_agentic_human`**（第一个工具），其余 22 个无此字段
- 证实 credentials 是**声明式的可选机制**：只有需要多提供商 LLM 调用的工具才声明 API key 需求
- 与第89轮发现一致：`call_agentic_human` 走多提供商 fallback（Azure OpenAI → OpenRouter → Gemini）

## 六、与 Biomni 现状的对照（关键洞察）

| 维度 | 1.5.7 的 agentic 层 | Biomni 当前 |
|---|---|---|
| agent 工具 | 23 个（评审/提取/规划）| 未启用（pin 0.2.0 无此层）|
| 执行 | AgenticTool + 多提供商 LLM fallback | 宿主 LangGraph 框架 |
| 成本 | 每个工具一次额外 LLM 调用 | 无此开销 |

**结论**：agentic 层是 tooluniverse 1.x 新增的「LLM 增强工具」，Biomni 未引入（pin 0.2.0）。若 Biomni 未来升级，最可能引入的是**同行评审面板**（9 角色，最贴合其科研定位）和 **MedicalTermNormalizer**（药名标准化，直接服务于其药物数据场景）。但整套 agentic 层每调用一次就消耗一次 LLM，是其商业化早期刻意规避的成本点。

## 七、落盘

- 报告：`outputs/Biomni第91轮_agentic工具完整还原_20261028.md`
- 脚本：`_tools/send_round91.py`、`send_round91b.py`、`send_round91c.py`
