## 三项诊断结果

### STEP 1 — 参考数据库清单
`/mnt/fsx/` 在沙盒中**不存在**（`No such file or directory`）。`/mnt/` 下只有：`datalake, hibernation, memory, project-files, project-shared, results, shared-workspace, skills, user-results, user-uploads`。`/mnt/fsx/dbs/` 是 HPC 执行侧的挂载，沙盒不可见——间接证据：STAR 工具文档中引用了 `--genomeDir /mnt/fsx/dbs/star/GRCh38_v2.7.11b`，说明该路径存在于 HPC 容器内，但无法从本侧枚举其目录树。

### STEP 2 — 工具内省
- `hpc_search_tools("salmon")` → 命中：`salmon`（另有 multiqc/diamond/alphafold-v2）。salmon usage：容器内 `salmon` 在 PATH，输入挂 `/input`，输出挂 `/output`；`salmon index -t <fa> -i <idx> -k 31 -p 4`、`salmon quant -i <idx> -l A -1 R1 -2 R2 --validateMappings -o <out>`
- `hpc_search_tools("star")` → 命中：`star`（另有 multiqc/boltz-2/boltzgen）。STAR usage：`--genomeDir /mnt/fsx/dbs/star/GRCh38_v2.7.11b --readFilesIn ... --runThreadN 8 --quantMode GeneCounts` 等 4 种命令模板
- **`hpc_run_tool(tool_id: str, command: str, input_files: dict[str, str] | None = None) -> dict`** — 3 参数：`tool_id`（str，必填）、`command`（str，必填）、`input_files`（dict[str,str]，可选，默认 None）
- **`hpc_search_tools(query: str) -> list[dict]`** — 1 参数：`query`（str，必填）

### STEP 3 — 自定义流程冒烟测试
1. **构建**：`/workspace/preflight_probe/` 含 `main.nf`（`workflow { echo true }`）、空 `nextflow.config`、`conf/portable.config`（仅 `process { resourceLimits = [...] }` 块）
2. **Preflight（干净版）**：`preflight passed: 2 files`（EXIT=0）— **通过**
3. **故意破坏**：`nextflow.config` 加入 `executor = 'awsbatch'` 后，preflight 精确报错：
   ```
   preflight FAILED:
     - nextflow.config: User Nextflow config cannot override platform-owned settings: executor
   ```
   （EXIT=1）— 拒绝规则验证成立，随后已移除该行，preflight 恢复通过
4. **暂存**：`submission.py --stage` 完成，`pipeline_files = {main.nf, nextflow.config}`（`conf/portable.config` 按规则只暂存不提交），`not_submitted: []`
5. **提交**：`hpc_run_pipeline(pipeline_files=…, params={}, resources={cpus:2, memory_gb:4, time_hours:1})`

**Run ID: `ddfee583-ab36-4c9d-a220-f8d4d9ce8be6`**（status: staging）。按要求不轮询，等平台回调。