# Biomni 第87轮深挖报告：三层 HPC 架构还原 + PyPI 版本对比

> 时间：2026-10-28
> 轮次：第87轮
> 主题：HPC results 接线解密、三层架构最终映射、PyPI 版本差距分析

---

## 一、三层 HPC 架构完整还原（解答第86轮 results 疑问）

### 顶层模块对比（marshal 反编译）

**`tool/hpc.pyc`（单工具层）**：
- 有 `_get_results_dir()` 私有 helper + `hpc_get_job_results(job_id)`
- 7 个公开函数：`hpc_search_tools`、`hpc_run_tool`、`hpc_get_job_results`、`hpc_list_jobs`、`hpc_get_logs`、`hpc_cancel_job`

**`tool/hpc_pipelines.pyc`（pipeline 层）**：
- **故意不暴露 results 函数**（11 个公开函数，无 results）
- `hpc_run_pipeline` 含 10 个参数：`pipeline_url`、`revision`、`nextflow_config`、`profile`、`pipeline_files`、`params`、`input_files`、`resources`、`name`、`budget_credits`
- 含 `is_custom_image_building_enabled()` 和 `_require_pipeline_capability()` 两个守卫

**`tool/hpc_client/__init__.pyc`（极简 facade）**：
- re-export：`run_tool`、3 个错误类（`HPCAPIError`/`HPCAPIJobError`/`HPCAPITimeoutError`）、`hpc_api_run`、`is_hpc_enabled`

### results 接线解密（第86轮疑问的答案）
- **单工具**：`hpc_get_job_results` → `hpc_api_get_results` + 本地确定输出目录（`_get_results_dir()`），复制完成 job 输出到会话 results 区
- **pipeline**：结果由平台复制到 `/mnt/results/pipeline-{run_id}/outputs/`，在 completion callback 前完成——所以公开表面只需 status/logs/cancel/resume/resubmit
- **raw 层** `hpc_api_get_pipeline_results` 供其他调用方使用，非公开 API

### 三层架构最终映射
```
biomni.tool.hpc / hpc_pipelines          (公开 API + 能力门控 + results dir)
  └─ hpc_client.hpc_tools / hpc_pipelines    (编排、轮询、staging、blocklist)
      └─ hpc_client.hpc_api + builders/       (raw REST 调用 + 每工具命令构建器)
```

### 统一 guard-then-delegate 模式
能力检查（`_require_pipeline_capability`/`is_hpc_enabled`）→ log → 转发 client 层（api_url/hpc_token 从 `_get_hpc_api_config()` 填充）

---

## 二、PyPI 版本对比（pip index 实测）

| 包 | 已装 | PyPI 最新 | 差距 |
|---|---|---|---|
| `tooluniverse` | **0.2.0** | **1.5.7** | 落后几十个版本 |
| `phylo-biomni-tool` | 0.1.7 | **不在公开 PyPI** | 私有分发 |
| `fastmcp` | 3.2.4 | 4.1.4 | 落后一个主版本 |
| `biopython` | 1.85 | 1.88 | 落后两个次版本 |

### 关键洞察

1. **`tooluniverse` 0.2.0 是早期世代**：我们审计的代码（215 工具、FDA/Monarch/OpenTargets 专用、断裂的 stateless_http header）是项目早期版本。1.x 系列很可能已重写大部分，包括 fastmcp 兼容性修复。升级会改变工具数量和行为，所以 **pin 是平台稳定性考量下的刻意选择**。

2. **`phylo-biomni-tool` 是私有分发**：与 dist-info 的 `direct_url.json` 一致，从私有 URL/index 安装，无法公开版本对比。

3. **fastmcp 修复必须来自生成器模板**（或 tooluniverse 升级）：tooluniverse 0.2.0 生成器目标 fastmcp 1.x API，当前 PyPI 历史版本无法满足。

4. **沙箱到 PyPI 的 egress 正常**（所有查询返回实时数据）——又一个 egress 契约确认。

---

## 三、本轮新增探测脚本
- `E:\ResDomain\_tools\send_round87.py` — 包装层 vs raw 层对比
- `E:\ResDomain\_tools\send_round87b.py` — pip index PyPI 版本查询

---

## 四、后续候选方向
1. 观察付费档 GPU 调度行为（非主线）
2. Adaptyv 集成开启路径（API-key 获取）
3. 深挖 tooluniverse 1.5.7 的变更（对比 0.2.0，看 fastmcp 修复是否已合入）
