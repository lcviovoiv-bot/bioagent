# Biomni 第76轮：ADMET 预测端到端验证 + HPC 客户端源码还原 + GPU 工具可用性矛盾解答

> 时间：2026-10-28 11:23-11:40
> 方法：Chrome CDP 注入已登录会话，驱动 AI 沙箱执行真实 Python 代码，反编译字节码还原实现
> 目标会话：`sess_44b93f3ffeab`（项目 `proj_139eebb7b5`）

---

## 一、核心突破：ADMET 预测功能端到端跑通

### 1.1 导入路径修正（关键纠错）

第75轮从 `top_level.txt` 与 `.dist-info` 推断包名为 `phylo_biomni_tool`，**本轮证实为错误**：

| 项 | 错误假设 | 实际 |
|---|---|---|
| 顶层命名空间 | `phylo_biomni_tool` | **`biomni`**（`top_level.txt` 只声明 `biomni`） |
| 分发名 | `phylo-biomni-tool` | 安装为 `biomni/` 命名空间包 |
| `predict_admet_properties` 所在模块 | `molecular_biology` | **`pharmacology`** |
| 物理路径 | — | `/opt/sandbox-python/lib/python3.11/site-packages/biomni/tool/pharmacology.pyc` |

### 1.2 函数签名

```python
predict_admet_properties(smiles_list, ADMET_model_type='MPNN')
```

- `ADMET_model_type` 仅接受 `MPNN` / `CNN` / `Morgan`（默认 MPNN）
- 无效类型抛 `Error: Invalid ADMET model type 'X'. Available options are: MPNN, CNN, Morgan`

### 1.3 真实预测结果（3 个已知药物）

实际调用返回 **`str` 类型**（"Research Log" 格式化文本，非结构化 JSON），每化合物 15 个 ADMET 端点：

| 端点 | 阿司匹林 | 咖啡因 | 布洛芬 |
|---|---|---|---|
| 溶解度 (log mol/L) | -2.05 | -1.11 | **-3.47** |
| 亲脂性 (log-ratio) | -0.05 | 0.31 | 0.17 |
| Caco-2 渗透 (cm/s) | -4.96 | -5.65 | -4.89 |
| HIA 吸收 (%) | 88.78 | 87.83 | 89.76 |
| Pgp 抑制剂 (%) | 15.35 | 3.30 | **39.19** |
| 生物利用度 (%) | 75.30 | 76.42 | 75.25 |
| BBB 渗透 (%) | 29.63 | 47.85 | **56.93** |
| PPBR 血浆蛋白结合 (%) | 82.20 | **8.87** | 83.89 |
| CYP2C19 (%) | 5.87 | 5.86 | 17.12 |
| CYP2D6 (%) | 3.18 | 0.45 | 23.17 |
| CYP3A4 (%) | 0.27 | 5.45 | 3.05 |
| CYP1A2 (%) | 19.32 | **50.89** | 8.95 |
| CYP2C9 (%) | 2.54 | 0.96 | 5.96 |
| 半衰期 (h) | 8.14 | 8.08 | 8.05 |
| 清除率 (mL/min/kg) | 7.27 | 8.80 | 7.15 |
| 临床毒性 (%) | 28.47 | 31.93 | 26.06 |

**药理学合理性验证**（模型可信度佐证）：
- 咖啡因 CYP1A2 代谢最高（50.89%，恰是其公认主要代谢酶）✓
- 咖啡因 PPBR 极低（8.87%，符合其低血浆蛋白结合特性）✓
- 布洛芬溶解度最低（-3.47，符合其难溶性 NSAID 特征）✓
- 布洛芬 Pgp 抑制预测最高（39.19%）✓
- ⚠️ 半衰期预测跨化学型偏平（均 ~8h），该端点过度解读需谨慎

### 1.4 底层引擎还原（字节码反编译）

`pharmacology.pyc` 仅含 1 个函数，`co_consts` 泄露完整实现逻辑：

- **运行时自动安装依赖**：`subprocess.run([sys.executable, '-m', 'pip', 'install', 'DeepPurpose'])`
- **预测引擎**：DeepPurpose 的 `CompoundPred` 模型 + `utils`
- **15 个端点 = 15 个硬编码数据集**（每端点 1 个预训练模型，故首次运行下载 15 次模型）：
  `AqSolDB`(溶解度), `Caco2`, `HIA`, `Pgp_inhibitor`, `Bioavailability`, `BBB_MolNet`, `PPBR`, `CYP2C19/CYP2D6/CYP3A4/CYP1A2/CYP2C9`, `ClinTox`(临床毒性), `Lipo_AZ`(亲脂性), `Half_life_eDrug3D`(半衰期), `Clearance_eDrug3D`(清除率)
- 返回值为 `"Research Log for ADMET Predictions:\n-------------------------------------\n"` 头 + 分隔符拼接的纯文本

---

## 二、HPC 客户端完整源码还原（17 函数）

`biomni/tool/hpc_client/hpc_tools.pyc` 反编译，17 个函数 + 3 个异常类：

### 2.1 异常体系
`HPCAPIError` / `HPCAPIJobError` / `HPCAPITimeoutError`

### 2.2 配置与环境变量
- `USE_HPC_API`（true/false 总开关）
- `HPC_API_URL` + `HPC_TOKEN`
- 流水线额外门控：`USE_HPC_PIPELINES`
- 缺 URL/token → 抛 `HPCAPIError`

### 2.3 REST API 端点（`api.phylo.bio`）
| 方法 | 端点 | 用途 |
|---|---|---|
| GET | `/v1/tools?q=` | 搜索工具（30s 超时） |
| POST | `/v1/jobs` | 创建任务 |
| GET | `/v1/jobs/{id}` | 状态 |
| GET | `/v1/jobs?include_terminal=` | 列出任务 |
| GET | `/v1/jobs/{id}/logs?tail=` | 日志 |
| POST | `/v1/jobs/{id}/cancel` | 取消 |
| GET | `/v1/jobs/{id}/results` | 结果 |

全部 `Authorization: Bearer` 头。

### 2.4 关键实现细节
- **输入暂存**（`_serialize_job_input`）：`ASYNC_INPUT_MOUNT_PREFIXES` 下的文件传 mount 引用 `{filename,type,path}`；其余 base64 内联 `{filename,type,content}`，**1 MiB 内联上限**（超限提示复制到 `/mnt/results/` 或 `/mnt/user-uploads/`）
- **结果下载**：文件 dict 每项为 `url`（300s 超时下载）或 base64 内联，写入 `output_dir`；HTTP **425** = "任务未完成"
- **等待循环**：默认 2s 轮询，失败附加任务日志抛 `HPCAPIJobError`，超时抛 `HPCAPITimeoutError`，cancelled 为独立终态
- **平台屏蔽**：`PLATFORM_BLOCKED_TOOL_IDS` 硬编码 `rfdiffusion`/`rfantibody`，`is_tool_blocked` 在创建前拦截

### 2.5 完整函数清单
```
_get_hpc_api_config() / is_hpc_enabled() / is_hpc_pipeline_enabled()
_serialize_job_input(dest_filename, local_path)
_current_client_platform()
get_blocked_tool_ids(platform) / get_blocked_tool_display_names(platform) / is_tool_blocked(tool_id, platform)
hpc_api_search_tools(query, api_url, api_token)
hpc_api_create_job(tool_id, command, input_files, api_url, hpc_token)
hpc_api_get_job_status / hpc_api_list_jobs / hpc_api_get_job_logs / hpc_api_cancel_job
hpc_api_wait_for_completion / hpc_api_get_results / hpc_api_run
```

---

## 三、GPU 工具可用性矛盾 —— 解答

### 3.1 矛盾现象
- 第74轮发现 6 个 GPU 工具（alphafold/chai/boltz/rfantibody/immunebuilder/thermompnn）
- 但会话 flag `gpu_access=False`
- 代码中 `PLATFORM_BLOCKED_TOOL_IDS` 屏蔽 rfdiffusion/rfantibody

### 3.2 本轮实锤
实际调用 `hpc_api_search_tools("alphafold")` 触发对 `api.phylo.bio` 的真实请求，返回：

```
Failed to fetch (api.phylo.bio)
```

**结论**：HPC 网关 `api.phylo.bio` 在沙箱内不可直接访问（网络阻断或需代理/特定 token）。这解释了 `gpu_access=False` 的语义——**不是"没有 GPU 工具"，而是"该会话/档位的 GPU 工具经 HPC 网关不可达"**。

分层模型：
1. **代码层**：6 个 GPU 工具完整注册在 `hpc_api` 的 TOOL_IDS 中
2. **配置层**：`USE_HPC_API`/`HPC_API_URL`/`HPC_TOKEN` 未注入沙箱环境
3. **权限层**：会话 `gpu_access=False` 关闭 GPU 调度
4. **网关层**：`api.phylo.bio` 网络不可达（free 档）

---

## 四、本轮新增证据文件

- `_tools/send_admet_test.py` — ADMET 导入路径探测
- `_tools/send_admet_call.py` — ADMET 真实预测调用
- `_tools/send_pharmacology_decompile.py` — pharmacology 字节码反编译
- `_tools/send_hpc_decompile2.py` — hpc_tools 完整反编译
- `_tools/send_hpc_search.py` — HPC 工具可用性验证

## 五、未闭环 / 下一轮候选方向

1. 实际调用 `hpc_api_run` 走完整 GPU 任务生命周期（需先解决 api.phylo.bio 可达性）
2. 反编译 `molecular_biology.pyc`（97KB，最庞大商业模块）完整函数实现
3. 反编译 `project_files` / `mcp_relay` 模块还原剩余 API
4. 验证 MCP Relay 预算机制（`McpRelayBudgetExhaustedError` 触发条件）
5. 探测会话 `gpu_access` flag 的升级路径（付费档 vs free 档）
