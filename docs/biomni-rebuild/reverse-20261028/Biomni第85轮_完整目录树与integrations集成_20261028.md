# Biomni 第85轮深挖报告：完整目录树 + integrations 子包收官

> 时间：2026-10-28
> 轮次：第85轮
> 主题：22 文件完整目录树、__init__ 顶层导出、Addgene/Adaptyv 集成还原

---

## 一、biomni.tool 完整目录树（22 个 .pyc，~215KB，三层）

```
tool/                                    # 8 顶层模块
  __init__.pyc        (1430 B)
  hpc.pyc             (6157 B)
  hpc_pipelines.pyc   (8037 B)
  manage_biomnis.pyc  (3624 B)
  mcp_relay.pyc       (5918 B)
  molecular_biology.pyc (97521 B)
  pharmacology.pyc    (4610 B)
  project_files.pyc   (26338 B)
tool/hpc_client/                         # 4 文件 + 6 builders
  __init__.pyc        (494 B)
  hpc_api.pyc         (3482 B)
  hpc_pipelines.pyc   (17517 B)
  hpc_tools.pyc       (24789 B)
  builders/
    __init__.pyc      (641 B)
    alphafold.pyc     (3454 B)
    boltz.pyc         (2195 B)
    chai.pyc          (2873 B)
    immunebuilder.pyc (1925 B)
    rfantibody.pyc    (4901 B)
    thermompnn.pyc    (1107 B)
tool/integrations/                       # 3 文件（本轮新发现）
  __init__.pyc        (1426 B)
  _api_internal.pyc   (2333 B)
  addgene.pyc         (6134 B)
```

**结论：命名空间包里没有其他隐藏文件。**

---

## 二、`__init__.pyc` 顶层导出

### 版本不一致（重要发现）
- `__version__ = '0.1.0'`（代码内部版本）
- distribution 版本 `0.1.7`（wheel metadata）
- **两者独立版本管理**，不一致是常态

### 显式 re-export（完整 HPC 表面）
- **6 个单工具函数**：`hpc_search_tools`、`hpc_run_tool`、`hpc_list_jobs`、`hpc_get_job_results`、`hpc_get_logs`、`hpc_cancel_job`
- **11 个 pipeline/build 函数**：`hpc_run_pipeline`、`hpc_get_pipeline_status`、`hpc_get_pipeline_logs`、`hpc_cancel_pipeline`、`hpc_resume_pipeline`、`hpc_resubmit_pipeline`、`hpc_search_pipelines`、`hpc_get_pipeline_guide`、`hpc_build_image`、`hpc_get_build_status`、`hpc_get_build_logs`

### 模块级 `__getattr__`（懒加载）
- `biomni.tool.hpc` 首次访问时才触发子模块导入，非包加载时
- `'name'` 字符串常量是懒加载器的错误消息（"cannot import name X"）

### 未导出的模块
`molecular_biology`、`pharmacology`、`project_files`、`mcp_relay`、`manage_biomnis`、`integrations/`（含 addgene）——可 `import biomni.tool.X` 但不 re-export。

---

## 三、integrations/ 子包完整还原（本轮核心突破）

### 1. `addgene.pyc`（Addgene 质粒库客户端，4 函数）
| 函数 | 用途 |
|---|---|
| `search_plasmids()` | 富过滤搜索（name/genes/purpose/species/depositor/backbone/vector_types/expression/promoters/mutations/tags/bacterial_resistance/克隆方法/industry 可用性 + 分页排序）|
| `get_plasmid(plasmid_id)` | 获取质粒 |
| `get_plasmid_with_sequences(plasmid_id)` | 获取质粒+序列 |
| `get_addgene_sequence_files(plasmid_id)` | 获取序列文件 |

**关键**：所有请求经平台后端 `/v1/proxy/addgene`（**服务端代理，非沙箱直连**）。

### 2. `_api_internal.pyc`（共享代理传输层）
- `_get_auth()`：env 凭证（与其他客户端相同模式）
- `_make_proxy_request(proxy_path, method, path, params, json_data, timeout)`：两级 URL 方案（平台代理路由 + 上游 API 路径）

### 3. `integrations/__init__.pyc` 重大发现——adaptyv 模块
引用了 `adaptyv` 模块的 **15 个蛋白表征函数**：
- `create_experiment`、`add_sequences_to_experiment`、`confirm_experiment`、`get_result`、`list_experiment_results`
- `get_quote`、`get_invoice`、`estimate_cost`
- `get_target`、`list_targets`、`get_sequence`、`list_sequences`、`list_experiments`、`list_experiment_updates`、`list_experiment_sequences`

**关键**：`adaptyv.pyc` **不在发布树里**——`try/except ImportError` + `_ADAPTYV_AVAILABLE=False` flag。

**结论**：Adaptyv 蛋白表征服务是**按 API-key 可用性 gated 的可选集成**，此部署上 `biomni.tool.integrations.adaptyv` 不存在。

---

## 四、审计终极状态（两个包每个文件均已枚举检查）

### biomni（22 文件，全部 .pyc 字节码级还原）
- 8 顶层模块 + 4 hpc_client + 6 builders + 3 integrations + 1 __init__

### tooluniverse（9 文件，全部 .py 源码逐行审计）
- 8 代码文件 + 1 __init__ + 4 个 JSON 工具定义（data/ 子目录）

### 端到端验证清单（累计）
| 集成 | 状态 |
|---|---|
| Open Targets | ✅ live |
| openFDA | ✅ live |
| NCBI Entrez | ✅ live |
| HPC API（任务生命周期）| ✅ live |
| 项目历史 | ✅ live |
| ADMET 预测 | ✅ live |
| Addgene 质粒库 | 经服务端代理（未实测，需平台后端）|
| Adaptyv 蛋白表征 | ❌ 未部署（API-key gated）|
| MCP server | ❌ dead（fastmcp 版本冲突）|

---

## 五、本轮新增探测脚本
- `E:\ResDomain\_tools\send_round85.py` — 完整目录树 + __init__ 导出
- `E:\ResDomain\_tools\send_round85b.py` — integrations 子目录反编译

---

## 六、后续候选方向
1. PyPI 版本对比（tooluniverse 0.2.0 / phylo-biomni-tool 0.1.7 是否有更新）
2. 实测 Monarch 多表型疾病交集（最后一个未实测的工具类型）
3. 深挖 `hpc_client/hpc_pipelines.pyc`（17517 B，比顶层 hpc_pipelines 大，可能含 pipeline 编排逻辑）
4. 汇总 12 轮成果 → 产出最终《Biomni 完整逆向调研总结》
