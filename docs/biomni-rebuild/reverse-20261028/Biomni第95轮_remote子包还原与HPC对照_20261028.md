# Biomni 第95轮：remote/ 子包还原与 Phylo HPC 最终对照

## 一、remote/ 子包 = ToolUniverse 的托管 GPU 模型层

`tooluniverse/remote/` 含 **~30 个 remote 模型工具**，与 Phylo HPC 工具目录高度映射。

### 完整工具谱（按领域）
| 领域 | 工具 |
|---|---|
| **单细胞/scvi 家族** | scvi, scanvi, scrublet, celltypist, singler |
| **轨迹与组成** | scvelo, cellrank, monocle3, paga, slingshot, milo, harmony, liana, tangram |
| **染色质/基因组** | chrombpnet, enformer, borzoi, macs3, ldsc |
| **空间转录组** | squidpy, cell2location, transcriptformer |
| **蛋白/多组学** | esm（蛋白 LM）, mofa（多组学）, immune_compass, pinnacle |
| **其他** | depmap_24q2, docker_llm（供给套件）|
| **MCP servers** | boltz, rfdiffusion2, uspto_downloader, human_expert_feedback |

## 二、boltz_mcp_server.py 完整还原（2.9KB）

### 关键代码结构
```python
from fastmcp import FastMCP
from tooluniverse.boltz_tool import Boltz2DockingTool
from tooluniverse.server_security import get_fastmcp_token_auth, run_fastmcp_server

server = FastMCP("Boltz-2 MCP Server", auth=get_fastmcp_token_auth())
agents = {cfg["name"]: Boltz2DockingTool(tool_config=cfg) for cfg in boltz_tools}
_BOLTZ_REQUEST_LOCK = threading.Lock()

@server.tool()
def boltz2_docking(sequence, ligands, recycling_steps=3, sampling_steps=200,
                   diffusion_samples=1, step_scale=1.638, use_potentials=False,
                   return_structure=False, use_msa_server=True): ...
```

### 三个关键印证
1. **`get_fastmcp_token_auth()` 来自 server_security**——现代 API（无 `stateless_http`），坐实 fastmcp 兼容性已修复
2. **`threading.Lock` 请求串行化**——GPU 安全（同一时刻只跑一个 docking）
3. **工具配置从 sibling JSON 加载**（`boltz_client_tools.json`）

## 三、核心对照：同一 Boltz-2 能力的两种部署形态

| 维度 | tooluniverse 1.5.7 | Phylo HPC 层 |
|---|---|---|
| 暴露方式 | `FastMCP + Boltz2DockingTool` | `hpc_client/builders/boltz` 批任务 |
| 参数默认值 | recycling_steps=3, sampling_steps=200, step_scale=1.638 | **完全一致** |
| 执行模型 | MCP server 实时调用 | HPC 队列批任务 |
| 认证 | `get_fastmcp_token_auth()` | `EXTERNAL_API_TOKEN` Bearer |

**结论**：上游与 Phylo 使用**同一 Boltz-2 底层能力，参数默认值完全一致**，只是部署形态不同——上游走同步 MCP server，Phylo 走异步 HPC 批任务（更适合长时 GPU 计算）。

## 四、与 Phylo HPC 工具目录的完整映射

Phylo HPC 层的 6 个 GPU 工具（alphafold/chai/boltz/rfantibody/immunebuilder/thermompnn）中：
- **boltz** → 上游 `remote/boltz/`（MCP server 形态）
- **rfdiffusion2** → 上游 `remote/rfdiffusion2/`（MCP server 形态，但 Phylo 将其 `PLATFORM_BLOCKED_TOOL_IDS` 屏蔽）
- alphafold/chai/rfantibody/immunebuilder/thermompnn → 上游无对应 MCP server（Phylo 自建 builder）

这揭示了 **Phylo 的取舍**：对上游已提供 MCP server 的工具（boltz/rfdiffusion2），Phylo 选择自己用 HPC 批任务重新封装（统一队列管理、预算控制、屏蔽名单），而非直接复用上游 MCP server。

## 五、收官意义

- **最后一块对照验证完成**：remote/ 子包 ~30 工具的完整谱系 + boltz MCP server 的实现细节
- **"同一能力两条路径"最终印证**：Boltz-2 参数默认值在两条路径完全一致
- **Phylo 架构取舍清晰**：统一 HPC 队列管理优于复用上游异构 MCP server

## 六、落盘
- 报告：`outputs/Biomni第95轮_remote子包还原与HPC对照_20261028.md`
- 脚本：`_tools/send_round95.py`
