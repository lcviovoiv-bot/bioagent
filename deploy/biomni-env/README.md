# biomni-env — 上游 Biomni 环境层整抄（全量，不再"部分重写"）

> **本目录只是环境定义入库，不含镜像构建证据，未接入任何 docker-compose / Dockerfile。**
> 没有在这里构建过镜像，也没有验证过"能一次构建成功"。
> 体量参考：`fixed_env.yml` 约 **13 GB**；`setup.sh` 上游自述 **> 10 小时、≥ 30 GB**。
> "文件与上游逐字节一致" **不等于** "镜像可用"——这两件事是分开的。

本目录是 `snap-stanford/Biomni` 仓库 `biomni_env/` 的**文件级原样搬运**。里面每一个
`*.yml` / `*.json` / `*.sh` / `*.R` 都是上游文件逐字节复制，**没有任何改写、没有做过
"等价重排"、没有把精确 pin 换成版本范围**。

## 溯源

| 项 | 值 |
| --- | --- |
| 上游仓库 | `https://github.com/snap-stanford/Biomni` |
| 上游 pin（本仓库工具矩阵 / 软件库 / 数据湖统一引用的口径） | `400c1f366b96a35ca253e13c9b06c5076af41d65` |
| 本地快照 sha（实际搬运来源） | `77488682d7f687486742a19f5177a1ea37cfb698` |
| 快照说明 | `upstream/biomni/UPSTREAM-SOURCE.txt`（2026-11-29 从 `400c1f36` re-sync 到 `77488682`；该 re-sync **未改动 `biomni_env/`**，所以 `fixed_env.yml` 与 `400c1f36` 版本逐字节一致，已 diff 验证 IDENTICAL） |
| 搬运来源目录 | `upstream/biomni/biomni_env/` |

逐文件 sha256 见同目录 `SHA256SUMS`（GNU 格式，可直接校验）：

```bash
cd deploy/biomni-env
sha256sum -c SHA256SUMS
```

`SHA256SUMS` 里的哈希与 `upstream/biomni/biomni_env/` 下同名文件的 sha256 **完全相等**
（因为文件是 `cp` 复制的，不是生成的）。`tests/biomni-env-parity.test.ts` 会同时断言
"新目录哈希 == SHA256SUMS" 与 "新目录内容 == 上游内容"，任何一侧漂移都会红。

跑这个测试：

```bash
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts \
  --test --test-concurrency=1 tests/biomni-env-parity.test.ts
# 期望：29 pass / 0 fail / 6 suites
```

> ⚠️ **tsx 转换缓存陷阱**：改过这个测试文件后，若看见
> `ERROR: Invalid assignment target`（例如 `biomni-env-parity.test.ts:337:33`），
> 但源码那一行明明正常，**先清 tsx 缓存再跑**，不要去改代码：
> `rm -rf /tmp/tsx-$USER`（Linux/macOS）或 `rd /s /q %TEMP%\tsx-*`（Windows）。
> 根因是 tsx 的磁盘转换缓存键没有随文件内容失效，`--test` 的子进程加载到了改之前的
> 旧转换结果。自检：不走 `--test`（直接 `tsx tests/biomni-env-parity.test.ts`）通常能过。

## 文件清单与角色

| 文件 | 上游角色 | 说明 |
| --- | --- | --- |
| `fixed_env.yml` | 精确 pin 的 conda 环境（**瘦身版**） | `name: biomni_e1`，channels = `bioconda` / `conda-forge` / `defaults`（**顺序必须保留**，conda solver 的优先级就是 channels 顺序，重排会解出不同 build）。**714 个包 / 711 条精确 pin**：conda 段 235 包全部 `pkg=ver` 精确 pin（235/235，无范围）；pip 段 479 包，其中 476 条 `pkg==ver`，3 条**有意不钉**（`aiobotocore` / `boto3` / `botocore` —— boto 三件套互相约束版本，锁死任一个都解不出可用组合）。约 13 GB。**不含 R，也不含 `install_cli_tools.sh` 那 7 个自建二进制** —— 见下方「分层」 |
| `environment.yml` | 基础 agent 环境 | python 3.11 + langchain / langgraph 0.3.18 等 |
| `bio_env.yml` | 生物信息工具层 | blast / samtools / bowtie2 / bwa / bedtools / fastqc / trimmomatic / mafft / gseapy / mageck / plannotate + 一批 pip 包 |
| `bio_env_py310.yml` | Python 3.10 兼容环境 | `cnvkit` 等只支持 py3.10 的工具（copy number 分析用） |
| `r_packages.yml` | R 包层 | `r-essentials` + `r-base>=4.4` |
| `cli_tools_config.json` | 7 个 CLI 的下载 / 版本探测配置 | PLINK 2.0 / IQ-TREE / GCTA / BWA / FastTree / MUSCLE / HOMER |
| `setup.sh` | 全量 E1 安装入口 | 串起上面所有层，自述 **>10 小时、≥30 GB** |
| `install_cli_tools.sh` | CLI 安装器 | 按 `cli_tools_config.json` 下载并放置二进制 |
| `install_r_packages.R` | R 包安装器 | 读 `r_packages.yml` 的包清单 |
| `new_software_v008.sh` | 增量补包脚本 | 上游版本化增量入口，保留以维持 `setup.sh` 引用链完整 |

## 分层：建一个 env **≠** 齐了（运维必读）

上游 README 把 `fixed_env.yml` 描述为 *"a reduced conda environment without R or CLI tools"*
（约 13 GB）。**这句话的边界必须被理解对**，否则运维会以为 `conda env create -f fixed_env.yml`
建完就什么都齐了：

```
setup.sh  ──>  >10 小时 / ≥30 GB   （全量 E1）
  ├── environment.yml       基础 agent（python 3.11 + langchain/langgraph）+ pip 包
  ├── bio_env.yml           生物信息工具层（blast/samtools/bwa/bowtie2/… + 一批 pip）
  ├── r_packages.yml   +  install_r_packages.R       ← R 只从这里来
  └── cli_tools_config.json + install_cli_tools.sh   ← 7 个 CLI 二进制只从这里来

fixed_env.yml  ──>  ~13 GB          （瘦身版：把上面 python + bio 部分折叠成 714 条精确 pin）
                                     ⊂ setup.sh 的软件集合，但**不含 R、不含 7 个 CLI 二进制**
```

| 你要的东西 | `fixed_env.yml` 够不够 | 必须走哪条路 |
| --- | --- | --- |
| Python 3.11 + 711 条精确 pin 的科学计算栈 | ✅ 够 | `conda env create -f fixed_env.yml` |
| **R / `r-essentials` / `r-base>=4.4`** | ❌ 完全没有（`r-*` 包 0 条） | `r_packages.yml` + `install_r_packages.R`（或直接跑 `setup.sh`） |
| **PLINK 2.0 / IQ-TREE / GCTA / FastTree / MUSCLE / HOMER** | ❌ 完全没有 | `cli_tools_config.json` + `install_cli_tools.sh`（或直接跑 `setup.sh`） |
| **BWA** | ⚠️ 只有 conda 版 `bwa=0.7.19` | 若要 `install_cli_tools.sh` 那份**源码 build** 的 bwa，仍需跑该脚本 |

最后一行是最容易误述的一条：上游说的 "without CLI tools" 指的是 `cli_tools_config.json`
里那 **7 个自建二进制**，而 conda 生态的 `bwa=0.7.19` / `blast=2.16.0` / `samtools=1.22.1`
**是**钉在 `fixed_env.yml` 里的。所以准确说法是「`fixed_env.yml` 里没有那 7 个自建 CLI」，
而不是「`fixed_env.yml` 里没有 bwa」。这个区别已由
`tests/biomni-env-parity.test.ts` 的 `fixed_env.yml is the REDUCED env` 一组断言锁住，
防止文档说过头。

## 构建（不要在本仓库里跑，只在目标构建机上跑）

这些脚本会联网下载、创建 conda env、编译 R 包，**不属于 CI**，本仓库只入库不执行：

```bash
# (a) 基础 agent（最小）
conda env create -f environment.yml

# (b) 全量 E1（>10 小时，≥30 GB）
bash setup.sh

# (c) 精确 pin 的瘦身版（714 包 / 711 pin，约 13 GB）—— 注意：不含 R，也不含 7 个自建 CLI
conda env create -f fixed_env.yml

# (d) Python 3.10 copy-number 兼容环境
conda env create -f bio_env_py310.yml

conda activate biomni_e1
```

## 资源预期（照抄上游自述，不作乐观下调）

| 项 | 预期 |
| --- | --- |
| `setup.sh` 全量耗时 | **> 10 小时** |
| `setup.sh` 磁盘 | **≥ 30 GB** |
| `fixed_env.yml` 单独构建 | 约 13 GB |
| 测试过的平台 | 仅 **Ubuntu 22.04 x86_64**（上游自述），macOS 只在 `cli_tools_config.json` 的 downloads 里有预编译包 |
| 镜像化风险 | 见下文"边界与风险"第 3 条 |

## 与 `deploy/sc-spatial-tme/` 的边界（两套并存，不合并）

| 维度 | `deploy/sc-spatial-tme/`（`sc-base` / `sc-r` / `spatial-r` / `ngs-cli`） | `deploy/biomni-env/`（本目录） |
| --- | --- | --- |
| 来源 | 平台自己写的轻量环境（`environment-sc-base.yml` 用**版本范围**如 `numpy>=1.26,<2.2`） | 上游 `biomni_env/` **逐字节整抄**（精确 pin） |
| 定位 | 单细胞 / 空间转录组 / TME / FASTQ-QC 的**轻量 CPU 生产环境** | Biomni 上游**全量 E1**（711 pin，含 R、CLI、py3.10 子环境） |
| 体积 | 百 MB ~ 数 GB | ≥ 30 GB |
| 是否生产镜像 | 是，`docker-compose.yml` 直接用 | **不是**。这里是环境定义与溯源，镜像化需另行决策 |
| 运行时名 | `sc-base` / `sc-r` / `spatial-r` / `ngs-cli` | `env-biomni`（`RuntimeEnvName` 里的名称） |

**不要**把 `biomni-env` 的内容塞进 `sc-base`：`sc-base` 是"约 1.9 GB 的进程内统计"环境，
把它扩成 30 GB 会同时毁掉构建时长和冷启动。两者是**并列**关系，不是继任关系。

## 7 个 CLI 的归属

上游 `cli_tools_config.json` 的 7 个 CLI（PLINK 2.0 / IQ-TREE / GCTA / BWA / FastTree /
MUSCLE / HOMER）此前在 SKU 目录里**没有显式归属**（对照表 P1 缺口）。

现在迁出到运行时可直接查询的 `src/lib/agent/biomni/env-cli-tools.json` +
`env-cli-tools.ts`：

- `biomniCliTools()` — 7 条全量
- `cliToolByName("BWA")` — 按上游显示名取单条
- `cliToolsForEnv("ngs-cli" | "env-biomni")` — 按运行时环境取可寻址工具集
- `src/lib/pipelines/catalog.ts` 新增 `runtimeEnvCliTools(env)` / `pipelineCliTools(id)`

归属口径（避免制造假能力）：

- **安装位置**是 `env-biomni`：这 7 个二进制由本目录的 `install_cli_tools.sh` 下载放置。
- **声明归属**（catalog 面向用户的那一侧）是 `ngs-cli`，因为 `ngs-cli` 是 NGS 编排的
  运行时环境名。但 `deploy/sc-spatial-tme/dockerfiles/Dockerfile.ngs-cli` 只装了
  `fastp` / `FastQC` / `MultiQC` / `STAR` / `samtools`，**没有**这 7 个 CLI；
  `ngs-analysis-v1` 的文案也明确写了"不在这里跑 BWA/GATK"。所以每条工具都带
  `runtimeNotes` 说明这条边界 —— 有归属，但不宣称 `ngs-cli` 镜像里现成就有。

## 边界与风险（明确写下，不含乐观假设）

1. **这台 checkout 里没有构建产物**：本目录只证明"环境定义与上游一致"，不证明"镜像能一次构建成功"。
2. **`defaults` channel 的可获得性**：`fixed_env.yml` 保留上游 `defaults` channel（Anaconda
   商业条款）。若以商业镜像分发，`defaults` 的许可需要单独确认，这属于法务决策，不在本目录擅自替换 channel。
3. **镜像体积 / 构建时长**：整抄后 `env-biomni` 是 **>10h 构建 + ≥30 GB** 的量级。它不能成为
   `sc-base` 的替代或默认运行时，否则每次 CI/冷启动都不可接受。若要做成镜像，必须先决定
   "预构建基础层 + 增量层"还是"完全不镜像"，见第 1 条的未验证状态。
4. **`sc-base` 与 `biomni-env` 并存的 SKU 路由歧义**：现在 `RuntimeEnvName` 里
   `sc-base` 与 `env-biomni` 同时存在，而 `control/internal/catalog/skus.json` 的 68 条
   list **没有 `env` 字段**，所以"某个 SKU 到底跑在哪套环境"只能靠
   `src/lib/pipelines/analysis-chain.ts` 的 `EXISTING_SKU_RUNTIME` 单表回答。两套环境并存后，
   如果将来给 SKU 加 `env` 字段，必须与 `EXISTING_SKU_RUNTIME` 同源，否则会出现两处口径不一致。
   本目录**没有**擅自改 SKU 目录。
