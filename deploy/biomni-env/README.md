# biomni-env — 上游 Biomni 环境层整抄（全量，不再"部分重写"）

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

## 文件清单与角色

| 文件 | 上游角色 | 说明 |
| --- | --- | --- |
| `fixed_env.yml` | 精确 pin 的 conda 环境 | `name: biomni_e1`，channels = `bioconda` / `conda-forge` / `defaults`（顺序保留）。**711 条精确 pin**（235 条 conda `pkg=ver` + 476 条 pip `pkg==ver`），依赖行合计 718（含 3 条 channel、1 条 `pip:`、3 条有意不锁版本的 pip 包 `aiobotocore` / `boto3` / `botocore`）。上游口径"不含 R 与 CLI 工具的瘦身版"，约 13 GB |
| `environment.yml` | 基础 agent 环境 | python 3.11 + langchain / langgraph 0.3.18 等 |
| `bio_env.yml` | 生物信息工具层 | blast / samtools / bowtie2 / bwa / bedtools / fastqc / trimmomatic / mafft / gseapy / mageck / plannotate + 一批 pip 包 |
| `bio_env_py310.yml` | Python 3.10 兼容环境 | `cnvkit` 等只支持 py3.10 的工具（copy number 分析用） |
| `r_packages.yml` | R 包层 | `r-essentials` + `r-base>=4.4` |
| `cli_tools_config.json` | 7 个 CLI 的下载 / 版本探测配置 | PLINK 2.0 / IQ-TREE / GCTA / BWA / FastTree / MUSCLE / HOMER |
| `setup.sh` | 全量 E1 安装入口 | 串起上面所有层，自述 **>10 小时、≥30 GB** |
| `install_cli_tools.sh` | CLI 安装器 | 按 `cli_tools_config.json` 下载并放置二进制 |
| `install_r_packages.R` | R 包安装器 | 读 `r_packages.yml` 的包清单 |
| `new_software_v008.sh` | 增量补包脚本 | 上游版本化增量入口，保留以维持 `setup.sh` 引用链完整 |

## 构建（不要在本仓库里跑，只在目标构建机上跑）

这些脚本会联网下载、创建 conda env、编译 R 包，**不属于 CI**，本仓库只入库不执行：

```bash
# (a) 基础 agent（最小）
conda env create -f environment.yml

# (b) 全量 E1（>10 小时，≥30 GB）
bash setup.sh

# (c) 精确 pin 的瘦身版（无 R、无 CLI，约 13 GB）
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
