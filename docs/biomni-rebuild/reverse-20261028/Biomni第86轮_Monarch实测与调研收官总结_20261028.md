# Biomni 第86轮深挖报告：Monarch 实测 + HPC Pipeline 编排 + 调研收官

> 时间：2026-10-28
> 轮次：第86轮
> 主题：最后收尾验证（Monarch 多表型 + HPC pipeline 编排）与完整逆向调研最终总结

---

## 一、Monarch 多表型疾病交集实测（最后一个未测工具类型）

### 实测结果
工具名纠正：真实工具名是 `get_joint_associated_diseases_by_HPO_ID_list`（非类名 `MonarchDiseasesForMultiplePheno`），参数为 `HPO_ID_list`。

用 **HP:0001250（癫痫）+ HP:0001249（智力障碍）** 查询交集，返回大量真实罕见综合征：

```
methylmalonic aciduria and homocystinuria type cblD
intellectual disability, X-linked 49
autosomal recessive limb-girdle muscular dystrophy type 2T
chromosome 16p11.2 duplication syndrome
Wolcott-Rallison syndrome
spinocerebellar ataxia, autosomal recessive 23
X-linked intellectual disability-short stature-overweight syndrome
incontinentia pigmenti
Schaaf-Yang syndrome
NARP syndrome
neurofibromatosis type 1 due to NF1 mutation
...
```

### 关键验证
- **临床表型完全正确**：癫痫 + 智力障碍交集返回的正是同时具有这两特征的罕见综合征
- **fan-out-and-intersect 逻辑坐实**：每 HPO 词一次 Monarch API 调用（limit=500），然后疾病标签集合交集（第81轮读到的 restful_tool.py 逻辑）

---

## 二、`hpc_client/hpc_pipelines.pyc`（17517B）编排逻辑还原

### 12 函数 = raw API 层（完整 pipeline 生命周期）
| 阶段 | 函数 |
|---|---|
| 发现 | `hpc_api_search_pipeline_guides`、`hpc_api_get_pipeline_guide` |
| 运行 | `hpc_api_run_pipeline`（含 `budget_credits`、`PIPELINE_SUBMIT_TIMEOUT_SECONDS`）|
| 监控 | `hpc_api_get_pipeline_status`、`hpc_api_get_pipeline_results`、`hpc_api_get_pipeline_logs` |
| 控制 | `hpc_api_cancel_pipeline`、`hpc_api_resume_pipeline`、`hpc_api_resubmit_pipeline` |
| 镜像构建 | `hpc_api_build_image`、`hpc_api_get_build_status`、`hpc_api_get_build_logs` |

### 重要发现：results 检索的接线差异
- raw 层暴露了 `hpc_api_get_pipeline_results`
- 但公开 `biomni.tool.hpc_pipelines` 包装层**没有对应函数**（只暴露 status/logs/cancel/resume/resubmit）
- 结论：results 检索在其他地方接线（可能经项目文件系统 S3 路径，而非 API）

---

## 三、完整逆向调研最终总结（第57-86轮）

### 调研规模
- **30 轮深挖**（第57-86轮）+ 30 份报告 + 1 份白皮书 + 1 份增量文档
- 覆盖：REST 盲探 → CDP 前端抓包 → 真实会话创建 → 沙箱镜像解包 → 商业包源码还原 → 端到端验证 → 完整收官

### 方法论演进（三层突破）
| 阶段 | 轮次 | 方法 |
|---|---|---|
| REST 盲探 | 57-70 | 双 flag 体系、能力卡片、流水线 DAG、分子确认机制 |
| CDP 突破 | 71-73 | Chrome CDP 前端抓包、真实会话创建 |
| 源码还原 | 74-86 | 沙箱镜像解包、marshal 反编译、端到端验证 |

### 核心成果矩阵

| 领域 | 关键发现 |
|---|---|
| **架构** | 三层：LLM 编排 → ToolUniverse(开源,215工具) → biomni商业模块(私有,.pyc) → 内部网关 api.phylo.bio |
| **认证** | 双通道：浏览器 session_id + 沙箱 EXTERNAL_API_TOKEN（391字符 Bearer）|
| **商业包** | 7 模块 100% 还原（molecular_biology 28函数、hpc_client 17函数、project_files ~25、pharmacology 1、mcp_relay 7、manage_biomnis 4、hpc_api TOOL_IDS）|
| **命名空间** | biomni 是 PEP 420 隐式命名空间包，22 文件三层，__version__=0.1.0 vs distribution 0.1.7 |
| **引擎** | ToolUniverse 开源 .py，9 种 type_mapping，3 种 LLM 函数调用格式，215 工具精确统计 |
| **端到端验证** | 10+ 集成实测：ADMET/引物/PCR/OpenTargets/FDA/NCBI/HPC/Monarch 全部 live |

### 实现质量分层（关键结论）
| 等级 | 模块 | 说明 |
|---|---|---|
| ✅ 可靠 | ADMET、引物、PCR、ORF、OpenTargets、FDA、NCBI、HPC、Monarch | 真实可用、结果合理 |
| ⚠️ 缺陷 | design_simple_primer（静默 None）、TP53 查询（返回基因组记录）| 有 bug |
| ❌ 占位符 | Gibson 组装、Golden Gate | 返回 PLACEHOLDER |
| ❌ dead | MCP server（fastmcp 版本冲突）| 入口崩溃 |

### 安全发现
1. `gpu_access=False` 不阻断 HPC 程序化任务提交（create_job 成功），gating 在服务端调度层
2. 客户端 `is_tool_blocked` 仅检查 rfdiffusion/rfantibody 名单，不做 gpu_access 检查（权限检查缺失面）
3. Finish 特殊工具会让 evaluate_function_call 崩溃（properties:null 遇 .items()）

### 商业化成熟度排序
**ADMET > 分子生物学工具 > 组装功能（占位）> MCP 中继（部署关闭）> Adaptyv（API-key gated 未部署）**

---

## 四、本轮新增探测脚本
- `E:\ResDomain\_tools\send_round86.py` — Monarch 实测 + hpc_pipelines 编排

---

## 五、完整报告链（32 份交付物）

### 第57-86轮（30 份）
Biomni第57轮~第86轮，覆盖从镜像替换表、完整 API 面、流水线 DAG、能力卡片、分子确认机制、CDP 突破、真实会话、商业包源码、ToolUniverse 引擎到完整收官。

### 汇总文档（2 份）
- `Biomni商业包完整技术白皮书_20261028.md`（第80轮，7 模块白皮书）
- `Biomni产品还原与深挖增量_20261027.md`（早期增量）

---

## 六、后续可选方向（非主线）
1. PyPI 版本对比（tooluniverse/phylo-biomni-tool 是否有更新）
2. 深挖 pipeline results 的实际接线路径（S3 项目文件系统）
3. 观察付费档 GPU 调度行为
4. Adaptyv 集成开启路径（API-key 获取）
