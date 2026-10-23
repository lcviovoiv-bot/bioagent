# Biomni compose.py 逐行展开（第 48 轮）

> 任务：把平台流水线构建器 `compose.py`（559 行）逐行拆解，补全第 13 轮「八项判据只列要点、未展开」的缺口。
> 源码：`05_源码与平台内容/03_平台脚本源码/compose_py.py`（与 `02_HPC实证/r8_平台规则源码/compose_py.py` 同源）。
> 性质：零额度、纯静态源码精读。

---

## 0. 结论速览

`compose.py` 是**平台自定义流水线的「一键构建器」**：输入一份 `plan.json`，输出一个可直接提交 nf-core 的仓库。它把此前散在 preflight / lint_module / check_ext_args / check_wiring 里的检查**编排成一个确定的 6 步流水线**，最后打一个 JSON 总结 + 退出码。

**核心洞察**：`compose.py` 本身**不做检查判据的实现**，它是个**编排器（orchestrator）**——真正的检查逻辑在它 import 的两个技能目录的脚本里（`module-author` 的 `vendor_nfcore`/`lint_module`/`check_ext_args`/`check_wiring` 等，`validate` 的 `preflight`）。它的价值在于：**把「构建 + 校验 + 镜像替换 + 序列化兼容」串成一个确定性命令，并用退出码把结果分成 4 档**。

---

## 1. 文件头部与 docstring（1~25 行）

- 一句话定位：`Build (or rebuild) the pipeline repo from plan.json in one deterministic command.`
- docstring 精确列出 6 步执行顺序（这是全文件的总纲）：

| 步 | 动作 |
|---|---|
| 1 | 仓库若无 `main.nf`，先复制 `templates/pipeline` |
| 2 | vendor 所有 nf-core 组件（去重；subworkflow 的模块只 vendor 一次；已记录的保留） |
| 3 | scaffold 所有 local 组件（**只写仓库里还没有的文件**，已有模块/已改写的 bin/ 脚本绝不覆盖） |
| 4 | 替换 Seqera 托管镜像：走 index 的 biocontainers 替换，否则（非 offline）走 quay.io 最新构建，按 digest 锁定 |
| 5 | `render_configs.py` 渲染配置层和 README |
| 6 | 跑 local-script 校验、preflight、`lint_module.py`（modules/local/*）、`check_ext_args.py` |

- **退出码 4 档**：`0`=全部通过；`1`=某项检查失败；`2`=plan/目录错误；`3`=检查通过但某组件回退到 container-only。
- **可重跑**：改写 bin/ 脚本或 wiring 后重跑，会重新渲染 + 重新检查。

## 2. 常量与 import（26~50 行）

```python
NFCORE_REPO = "https://github.com/nf-core/modules.git"
NEEDS = {"module-author": ("vendor_nfcore","scaffold_local_module","lint_module",
                           "check_ext_args","check_wiring","find_container","validate_local_scripts"),
         "validate": ("preflight",)}
_PIN_RE      = re.compile(r"^([^=<>!\s]+)=+([^=<>!\s]+)")   # conda 版本 pin：name=version
_INCLUDE_RE  = re.compile(r"^\s*include\s*\{[^}]*\}\s*from\s*['\"]([^'\"]+)['\"]", re.M)
_VERSION_RE  = re.compile(r"(?<![0-9])([0-9]+\.[0-9]+)(?:\.[0-9]+)?(?![0-9])")
```

关键点：`NEEDS` 定义了「两个技能目录各需要提供哪些脚本」——`module-author` 要 7 个，`validate` 只要 `preflight` 1 个。这就是第 13 轮说的「preflight 是 validate 技能的唯一入口」。

## 3. ComposeError 与辅助函数

### 3.1 `ComposeError`（53 行）
唯一自定义异常：plan 或技能目录不可用时的「无法继续」错误（退出码 2 的触发源）。

### 3.2 `_container_branches(images)`（57~61 行）
从 nf-core 模块的 `containers` 列表里，拆出 docker / singularity 两个分支：非 `http` 开头 = docker（剥 `docker://` 前缀），`http` 开头 = singularity（Seqera 托管）。

### 3.3 `load_scripts(skill_dir, flag, names)`（64~91 行）
**动态 import 技能脚本**，是整条链路的「加载器」：
- 用 `importlib.util.spec_from_file_location` 从 `<skill_dir>/scripts/<name>.py` 加载；
- 模块名用 `sha256(scripts路径)[:12]` 做隔离（`_compose_<hash>_<name>`），避免两个技能目录同名脚本冲突；
- **关键细节**：加载前先 `sys.modules[spec.name] = module`，注释明确说明这是为了让 dataclass/pickle 能按名字找到模块；
- 任何异常（含 `SystemExit`——防止错误目录里的脚本直接 exit）都包成 `ComposeError`。

## 4. vendor / scaffold 阶段（94~188 行）

### 4.1 `_recorded(repo)`（94~101 行）
读 `modules.json`，返回 `{(kind, name): {"git_sha":..., "installed_by":[...]}}`。kind 用 `kind[:-1]` 去掉复数（`modules`→`module`），只取 `nf-core` 键下的条目。

### 4.2 `_vendor_all(...)`（104~137 行）—— 第 2 步
- 只处理 `kind=="nf-core"` 的组件；
- `direct` = 所有直接引用的 nf-core 组件集合（用于 `skip`，避免 subworkflow 里的模块被重复 vendor）；
- **已 vendor 判定**：若 `modules.json` 里已有同 commit 的记录（`have`/`requested_sha` 前缀匹配 `want`）且 `main.nf` 存在 → 记为 `already-vendored` 跳过；
- 否则调 `vendor_mod.vendor(...)`，`KeyError` 转成 `ComposeError`。

### 4.3 `_scaffold_all(...)`（140~176 行）—— 第 3 步
- 只处理 `kind=="local"` 的组件；
- **先 scaffold 到临时目录**，再「只复制真实仓库没有的文件」（`dest.exists()` → 记入 `kept` 跳过）；
- `bin/` 脚本若字节相同 → 记 `pristine`；
- 状态三档：`scaffolded`（全新）/ `kept`（全保留）/ `partial`（部分新增）；
- `bin_adapted` 判定：bin 脚本既不在 `written` 也不在 `pristine` → 说明用户改过。

### 4.4 `_wired(repo, rel_dir)`（179~188 行）
判断某组件是否已被 workflow include：扫 `workflows/**/*.nf`、`subworkflows/local/**/*.nf`、`main.nf`，用 `_INCLUDE_RE` 提取 include 目标，`resolve()` 后比对（排除注释——`_INCLUDE_RE` 是行首匹配）。

### 4.5 `_next_steps(...)`（191~204 行）
生成「还需人工做的事」清单：未适配的 bin 脚本、未 wire 的组件、container-only 回退的组件。

## 5. 镜像替换（207~256 行）—— 第 4 步核心

### 5.1 `_names(proc, targets)`（207~208 行）
展开 process 名 + selector 指向的所有目标名。

### 5.2 `_quay_pin(module_dir, ...)`（211~225 行）
从模块**唯一的**带版本 conda pin 反查 quay.io/biocontainers 最新 digest 镜像。失败原因枚举：`offline` / `multi-package`（多 pin）/ `no exact version` / `quay.io lookup failed` / `no build`。

### 5.3 `_replace_seqera(...)`（228~256 行）
镜像替换主逻辑：
1. 收集 plan 里已显式设 `container` 的 process（`explicit` 集合，跳过不替换）；
2. 对每个 Seqera 托管的模块：若 docker 分支非 Seqera → 直接用 docker；否则走 index 的 `biocontainers_replacement`，没有则 `_quay_pin`；
3. 替换结果落到 process 的 `container` 字段（`conf/modules.config`，vendored 文件不改）；
4. 替换不了的记入 `reasons`（供报告 `retained_upstream_images`）。

## 6. compose 主函数（259~338 行）—— 编排总入口

这是全文件的「心脏」，按 docstring 的 6 步串起来：

```
load_scripts(module-author) + load_scripts(validate)
→ 校验 plan 结构（name/params/processes 必填，component kind 合法）
→ 第1步 复制 template（若 main.nf 不存在）
→ index = vendor_nfcore.load_index()
→ 第2步 _vendor_all / 第3步 _scaffold_all
→ 第4步 _replace_seqera
→ 第5步 render_configs.write（写配置层 + README）
→ 第6步 组装 checks 字典（8 项检查）
→ 汇总 result（ok/vendored/configs/checks/warnings/next_steps）
```

### 6.1 八项检查字典（303~320 行）—— **第 13 轮「八项判据」的完整清单**

| # | checks 键 | 来源脚本 | 判据 |
|---|---|---|---|
| 1 | `preflight` | `pre.preflight(repo)` | 平台保留键/挂载/资源上限等（见第 13 轮） |
| 2 | `lint_module` | `lint_module.lint(m)` | modules/local/* 逐模块 lint，`check_bin` 跳过已适配的 |
| 3 | `validate_local_scripts` | `validate_local_scripts.validate` | 本地脚本依赖解析 |
| 4 | `check_ext_args` | `check_ext_args.check_repo` | 外部参数白名单 |
| 5 | `check_wiring` | `check_wiring.check_repo` | workflow 连线完整性 |
| 6 | `serialized_compatibility` | `_serialized_compatibility` | 序列化对象版本兼容（见 §7） |
| 7 | `gzipped_inputs` | `_gzipped_input_audit` | .gz 输入审计（见 §8） |
| 8 | `data_dependent_parameters` | `_data_warnings` | 数据依赖参数（见 §9） |

**`ok = not any(checks.values())`**——任何一项报错即整体失败。

### 6.2 退出码（518~521 行）
```python
def exit_code(summary):
    if not summary["ok"]: return 1
    return 3 if any(v["source"]=="container-only" for v in summary["vendored"]) else 0
```

## 7. gzip 输入审计 `_gzipped_input_audit`（341~361 行）—— 第 7 项

- 规则：`.gz` 输入**若不是 FASTQ**（`_FASTQ_GZ` 正则 `\.(fastq|fq)\.gz$`），默认拒绝——必须加 nf-core gunzip 步骤，或列进 `gz_ok`（消费者 meta.yml 声明读 .gz）；
- **默认拒绝（default-deny）的设计依据**（注释原文）：`nf-core meta.yml 很少给 input pattern`，且「round-2 和 round-4 Eval A 都是批准后才发现的 GTF 必须 gunzip」；
- `has_gunzip`：plan 里只要有名为 gunzip/decompress 的组件，就豁免。

## 8. 数据依赖参数 `_data_warnings`（364~402 行）—— 第 8 项

针对 DESeq2 的 `vst_nsub` 参数做「数据规模兜底」：
- 从 `vst_eligible_rows` / `expected_rows` 提取行数；
- 若 `vs_method=rlog` → 直接放行（rlog 不需要 nsub）；
- 若 `nsub` 未经验证 → 警告「record data_checks.deseq2.vst_eligible_rows 或用 rlog」；
- 若 `nsub > min(rows)//2` → 警告「无裕量」（因为「HPC 侧流水线的量化与 session 侧不同，HPC 侧可能更少行」，需留半量裕量）；
- 注释里记录了真实案例：round-3 A 有 125 行但仅 78 行 eligible；round-4 session 79 行 / HPC 78 行。

## 9. 序列化兼容 `_serialized_compatibility`（426~515 行）—— 第 6 项（最复杂）

这是八项里**最深的一项**，专门解决「跨模块传递序列化对象时版本不匹配」：

- `_serialized_library(pattern)`（449~457 行）：按文件后缀识别序列化库——`.h5ad`→anndata、`.rds`→r-base、`.pickle/.pkl`→python；
- `_runtime_version(pins, library)`（426~432 行）：从 conda pins 里反查某库的版本（`_VERSION_RE` 只取 major.minor）；
- `_module_pins(...)`（435~446 行）：读模块的 `environment.yml`，或从 index 里按 `modules/nf-core/<name>/...` 反查 conda；
- 主逻辑（460~489 行）：对每个 wiring edge，取 producer/consumer 各自 pin 的库版本，**major.minor 不一致即报错**（`connected steps must use one compatible major.minor version`）；
- anndata 特判（473~480 行）：若 anndata 无 pin，回退查 `scanpy` 版本；
- `_serialized_compatibility_errors_from_plan`（492~510 行）：无仓库时的降级路径，直接读 plan 的 `serialized_objects` + `runtime_versions`。

## 10. local 数据运行 `_local_data_runs`（405~423 行）

读 `reports/local-module-runs.json` 里记录的本地模块 smoke 结果；缺失 → 记 `status=missing`，并产生「pre-HPC gate/handoff warning」——即「本地模块没跑过冒烟测试，交接给 HPC 前必须人工确认」。

## 11. main 入口（524~555 行）

- `--check-plan`：**只跑 plan 级检查**（gzip + data-dependent），不写任何东西，是「gate 前」的轻量预检；
- `--offline`：绝不调 GitHub（对应 `NEXTFLOW_SKILLS_OFFLINE=1`），有快照用快照，否则 container-only；
- 错误处理：`ComposeError`/`OSError`/`JSONDecodeError` 统一打 `{ok:false, error}` + 退出码 2。

---

## 12. 与第 13 轮结论的衔接

第 13 轮记录的「八项检查判据」在此得到**逐函数定位**：

| 第 13 轮简称 | 本文件函数 | 补充的关键细节 |
|---|---|---|
| preflight | `pre.preflight`（外部） | 唯一不在本文件实现的，靠 `load_scripts("validate")` 引入 |
| lint_module | `lint_module.lint`（外部） | `check_bin` 参数会跳过已适配的 bin/ |
| validate_local_scripts | `validate_local_scripts.validate`（外部） | 产出 `errors`/`warnings`/`not_checkable` 三类 |
| check_ext_args | `check_ext_args.check_repo`（外部） | 配 `ext_args_allow` 白名单 |
| check_wiring | `check_wiring.check_repo`（外部） | `errors`/`warnings`（含 `unverified` 形状） |
| serialized_compatibility | `_serialized_compatibility`（本文件） | 详见 §9，anndata 特判是亮点 |
| gzipped_inputs | `_gzipped_input_audit`（本文件） | 默认拒绝 + gunzip 豁免 + `gz_ok` 白名单 |
| data_dependent_parameters | `_data_warnings`（本文件） | DESeq2 `vst_nsub` 半量裕量规则 |

## 13. 归档落点

- 报告：`01_报告/Biomni_compose逐行展开_第48轮_20261020.md`（本文件）
- 源码：`05_源码与平台内容/03_平台脚本源码/compose_py.py`（已存在，本轮精读）
