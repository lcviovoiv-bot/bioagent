# WB-TOOLS-08 收口交付证据 — WorkBuddy-6

工具依赖 CLI 严格参数与诚实就绪状态（在 #234 head `47e63ae5` 之上收口）。

## 身份与版本

- 包：WB6 / WB-TOOLS-08
- worktree：`/e/workbuddy/biogenius/wt-v31-wb6`（Windows `E:\workbuddy\biogenius\wt-v31-wb6`）
- branch：`workbuddy/bioagent-tool-readiness-20261023`
- base SHA：`47e63ae56cfdd64430cf26350b403e9a65704ac1`（#234 精确 head，续作，未 rebase 未 reset）
- head SHA：本回执所在提交（`git rev-parse HEAD`）
- 目标分支：main
- 来源候选（旧 #226 科学输入）：冻结待主控审查，本包未触碰。

## 交付文件（全部在独占范围内）

| 文件 | 动作 |
|------|------|
| `scripts/biomni-audit/tool-dependency-inventory.py` | 重构（严格参数 + inventory/strict 双模式 + 冻结 exit 语义） |
| `tests/test_tool_dependency_inventory.py` | 重构（单元 + 真实子进程 19 条） |
| `docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-6/README.md` | 新增（本文件） |

TS/API 侧（`src/lib/agent/biomni/tool-readiness.ts`、`src/app/api/ops/biomni/tool-readiness/route.ts`、`tests/biomni-tool-readiness.test.ts`）经回归确认无需改动，未触碰。

## 已知低优先级参数缺口的核实结论（验收 1）

在 `47e63ae5` 上逐项核实，缺口**确实存在**，因此本包按验收要求修复（非"已正确处理仅交证据"）：

| 缺口 | 修复前行为（head 47e63ae5） | 修复后 |
|------|------------------------------|--------|
| 未知选项 | `--unknown` 被静默忽略，输出全量 JSON，exit 0 | exit 2 + 固定安全错误（不回显输入） |
| 缺值 | `--tool`（无值）→ 打印 usage，exit 2 | exit 2 + 固定安全错误（保留，消息统一） |
| 重复/冲突选项 | `--tool a --tool b`、`--inventory --strict` 静默取其一 | exit 2 + 固定安全错误 |
| 未知工具名 | `--tool unknown` → 静默输出 `{}`，exit 0 | exit 2 + 固定安全错误 |
| 非法位置参数 | `positional` 被静默忽略 | exit 2 + 固定安全错误 |

（非法路径类：CLI 无路径参数；环境选择 = 用目标解释器运行本脚本，不靠 flag 指向路径。此语义已写入 help。）

## 冻结参数文档与 exit 语义（验收 2）

- 模式互斥：`--list` / `--inventory`（默认）/ `--strict`；`--tool NAME` 可与 inventory/strict 组合；`--help` 需单独。
- 退出码：`0` 成功；`2` 用法错误；`3` strict 未就绪；`4` 内部错误。
- `inventory` = 只读版本清单，always exit 0（除非参数错误）。
- `strict` = fail-closed 就绪检查，**仅当所有选中工具 status=ready 才 exit 0**；以 JSON 的 `ready`/`status` 字段为准，**不以 exit 0 视为 ready**。空依赖工具 → `unsupported` → 不 ready → exit 3。
- 参数错误输出为**常量** `tool-dependency-inventory: usage error`，不拼接、不回显 argv 或环境变量（已用 sentinel 子进程测试验证）。

## 依赖状态与诚实就绪（验收 3/4）

- 依赖版本仅来自 `importlib.metadata.version`（只读、不 import 目标包、不联网、不安装、不启动任务）；元数据损坏按 fail-closed 计为 missing。
- 环境识别仅记录 `platform` / `pythonExecutable` / `pythonVersion` / `pythonImplementation`，**不 dump `os.environ`**（测试断言无 `environ` 键、sentinel 不泄漏）。
- 每工具三态：`ready`（依赖齐备，注明"仅依赖在场、非执行证明"）/ `missing`（缺依赖）/ `unsupported`（无声明依赖，清单无法评估）。
- 不混淆"依赖版本在场"与"工具可运行"：`ready` 的 reason 显式声明"dependency presence only, not execution proof"。TS/API 侧继续以 `native`/`routed_pending`/`unverified`/`dependency_unknown` 区分注册、SKU 绑定、数据湖源锁与执行元数据，同名运行不上调为 verified。

## 本机验证结果（验收 5）

环境（如实记录）：

- OS：`Windows-11-10.0.26200-SP0`
- 解释器：`C:\Users\LC\.workbuddy\binaries\python\versions\3.13.12\python3.exe`（CPython 3.13.14，`python3`/`python` 同指该路径）

命令与结果：

- `python3 -m unittest tests.test_tool_dependency_inventory` → 退出码 0，**19/19 通过**（含真实子进程：`--help`/`--list`/默认 inventory/`--tool`/`--strict` 全工具/`--strict --tool`/unsupported 工具/9 类参数错误固定消息与 sentinel 不泄漏）。
- `NODE_ENV=test BIOGENIUS_TEST_MODE=1 ./node_modules/.bin/tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/biomni-tool-readiness.test.ts` → 退出码 0，**13/13 通过**（TS/API 合同回归）。

关键负例（真实子进程退出码/输出）：

- `--strict --tool annotate_celltype_scRNA` → exit 3，`ready:false`，scanpy/anndata/celltypist 全部 `missing`（本机未安装科学栈，如实报 not-ready）。
- `--strict --tool run_python_repl` → exit 3，`status:unsupported`（无声明依赖，fail-closed）。
- `--bogus supersecret`、`--tool`、`--tool a --tool b`、`--inventory --strict` → 均 exit 2，stderr 恰为常量消息，`supersecret` 不出现。

## 诚实声明（未验项）

- **真实 Linux / 天河环境未验证**：本机为 Windows 11，`scvi-tools/scanpy/anndata/celltypist/macs2/fair-esm/torch` 均未安装，strict 在本机恒为 not-ready。**不以 Windows 合成结果外推天河可运行**；天河就绪需在真实天河解释器下运行本脚本（`<venv>/bin/python tool-dependency-inventory.py`）取得该环境清单。
- 未跑生产构建、CI 未启动不算通过；未联网安装、未访问/写生产、未启动大任务。
- 未用 fixture 宣称科学输入 validated；#226 科学输入冻结待主控审查。
