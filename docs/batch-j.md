# Batch J

进程内、超出上限或请求未接通的模式即拒绝。不返回占位通量、优化序列、硬件动作或分割结果。

- `fba-metabolic-v1`：最多 12 个反应、8 个内部代谢物的化学计量 SBML，进程内有界单纯形。速率规则、扰动、信号网络、COBRApy，或 `BIOGENIUS_FBA_LP=0`，直接拒绝。
- `synbio-circuit-v1`：短 DNA 的 GC 与密码子计数。不做密码子优化，不仿真 SBML。`crispr-edit-v1` 仍是独立 SKU。
- `bioengineering-v1`：只复用 `crispr-edit-v1` 的短扩增子结局。钙成像、迁移、释药、肌纤维、神经轨迹和全细胞 ODE 拒绝。
- `lab-liquid-handler-v1`：`python3` 的 `ast.parse` 只检查语法。不 `exec`，不连接工作站。
- `pathology-image-v1`：256×256 以内的数值 mask，或 5000 行以内的测量表。

这些条目故意没有 `pipelines/tianhe/analysis.py` 副本。

GPU 权重 SKU 由 Batch L 调用真实程序，缺环境时仍拒绝，见 `docs/batch-l-gpu.md`：

- `protein-design-v1`
- `sc-foundation-v1`

`bioimaging-seg-v1` 仍只做阈值原型，不加载 nnU-Net。
