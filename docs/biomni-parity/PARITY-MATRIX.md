# BioAgent ↔ Biomni 能力对齐矩阵

> 生成日期：2026-11-03
> Biomni 侧：`upstream/biomni/biomni/tool_description/*.py`（官方工具描述，22 个学科域）
> BioAgent 侧：`control/internal/catalog/skus.json`、`src/lib/pipelines/real/registry.ts`、`src/lib/pipelines/real/runners/*.ts`
> 证据侧：`docs/biomni-rebuild/rea-20261103/01_报告/`（8 份深挖报告）

## 口径

| 状态 | 含义 |
|---|---|
| 完全复刻 `full` | 有真实实现且语义等价 |
| 部分复刻 `partial` | 只实现简化/汇总版本，或只覆盖部分参数 |
| 明确拒绝 `fail-closed` | 请求具名外部工具（MACS2、Cell Ranger、Vina…）直接失败，不返回占位 |
| 未实现 `missing` | 没有对应实现 |

> 2026-11-05 批次 3：services/biomni-worker/offline_tools.py 现有 25 个 stdlib 镜像 + 5 个精确 fail-closed 条目。
> 本文的状态/代码位置/差距列已按 matrix.csv 同步（full -> 完全复刻）；matrix.csv 仍是 manifest 的唯一来源。

> 2026-11-05 批次 3：services/biomni-worker/offline_tools.py 现有 25 个 stdlib 镜像 + 5 个精确 fail-closed 条目。
> 本文的状态/代码位置/差距列已按 matrix.csv 同步（full -> 完全复刻）；matrix.csv 仍是 manifest 的唯一来源。

> 2026-11-05 批次 3：services/biomni-worker/offline_tools.py 现有 25 个 stdlib 镜像 + 5 个精确 fail-closed 条目。
> 本文的状态/代码位置/差距列已按 matrix.csv 同步（full -> 完全复刻）；matrix.csv 仍是 manifest 的唯一来源。

> 2026-12-05 重算（真值重算，非口径调整）：264 行 = 224 工具 + 40 审计。工具行 full **0** / partial **211** / fail-closed **13** / missing **0**；审计行按原口径保留 13 / 11 / 6 / 10（合计即下表）。上游 biomni 已在参考运行时复活（21/22 域可导入），但 tool-oracle-receipts.json 的记录已过期，按「fresh receipt 才可 full」口径，原 30 条 full 全部降为 partial。**下表状态列已按 matrix.csv 同步；差距列仍是 2026-11-03 审计原文，未随本次重算改写**——实测结论以 `data/biomni-tools/upstream-coverage-20261205.json` 为准，来龙去脉见 `docs/biomni-parity/UPSTREAM-REVIVAL-20261205.md`。

## 总览

| 域 | 条目 | 完全复刻 | 部分复刻 | 明确拒绝 | 未实现 |
|---|---:|---:|---:|---:|---:|
| db-lit-protocol | 52 | 0 | 50 | 2 | 0 |
| chem-pharma | 34 | 0 | 34 | 0 | 0 |
| micro-imm-phys | 33 | 0 | 33 | 0 | 0 |
| cell-molecular | 23 | 0 | 23 | 0 | 0 |
| lab-synth-glyco | 21 | 0 | 21 | 0 | 0 |
| genomics | 19 | 0 | 18 | 1 | 0 |
| imaging-path | 17 | 0 | 7 | 10 | 0 |
| genetics-cancer | 15 | 0 | 15 | 0 | 0 |
| omics-support | 10 | 0 | 10 | 0 | 0 |
| rea-20261103 | 40 | 13 | 11 | 6 | 10 |
| **合计** | **264** | **13** | **221** | **20** | **10** |

## db-lit-protocol

> Biomni 三个模块共 52 个工具（database 40、literature 8、protocols 4）。BioAgent 有两条实现路径：SKU 真实 runner（database-query-v1 只放行 UniProt/GEO/ClinVar；structure-query-v1 只查 PDB/AlphaFold；literature-search-v1 只读 PubMed；protocols-lookup-v1 只查 3 条离线卡片；pharmacology-admet-v1 查 openFDA）与 agent 原生工具桥（无 SKU，直接 HTTP：UniProt/AlphaFold/InterPro/PDB/KEGG/STRING/ClinVar/dbSNP/GEO/arXiv/网页与 PDF 抽取）。统计：full 3、partial 13、fail-closed 1、missing 35。绝大多数缺口是公开 REST API 薄封装，可复刻；真正的外部依赖只有 IUCN/Synapse/protocols.io 的 token、BLAST 的外部算力与高级联网搜索的模型+搜索后端；无 GPU 与数据湖依赖。

| Biomni 工具 | 用途 | BioAgent SKU | 代码位置 | 状态 | 差距 |
|---|---|---|---|---|---|
| `query_pubmed` | 检索 PubMed 并返回标题、期刊与摘要 | literature-search-v1 | `src/lib/pipelines/real/runners/batch-f.ts (literature-search-v1) + src/lib/agent/biomni/registry.ts (NATIVE_IMPL.query_pubmed)` | 部分复刻 | esearch+efetch 取 PMID/标题/期刊/年份/摘要；仅条数上限 10、无降级重试查询。 |
| `extract_url_content` | 抽取网页正文文本（去导航与脚本） |  | `src/lib/agent/biomni/registry.ts (NATIVE_IMPL.extract_url_content)` | 部分复刻 | 抓取后去噪为纯文本，含 SSRF 主机校验与 20k 截断；用正则去标签而非 BeautifulSoup。 |
| `extract_pdf_content` | 抽取 PDF 正文文本 |  | `src/lib/agent/biomni/registry.ts (NATIVE_IMPL.extract_pdf_content) + src/lib/literature/pdf.ts` | 部分复刻 | URL 或页面内 PDF 链接→下载→抽文本，有页数与字符上限；扫描件仍需 OCR。 |
| `query_uniprot` | 按蛋白 accession 查 UniProt 条目（名称、基因、物种、序列长度） | database-query-v1 | `src/lib/agent/biomni/registry.ts (NATIVE_IMPL.query_uniprot) + src/lib/pipelines/real/runners/database-query.ts (database-query-v1)` | 部分复刻 | 只按 accession 取摘要字段，缺自然语言→任意 endpoint 与 max_results；纯 HTTP 可复刻。 |
| `query_alphafold` | 查 AlphaFold 预测结构与平均 pLDDT | structure-query-v1 | `src/lib/agent/biomni/registry.ts (NATIVE_IMPL.query_alphafold) + src/lib/pipelines/real/runners/batch-i.ts (structure-query-v1)` | 部分复刻 | 仅返回 prediction 元数据，无结构文件下载、residue_range、model_version；公开 API 可复刻。 |
| `query_interpro` | 查蛋白结构域与功能位点注释 |  | `src/lib/agent/biomni/registry.ts (NATIVE_IMPL.query_interpro)` | 部分复刻 | 只列 InterPro entry 的 accession/名称/类型，缺自然语言→endpoint 与分页；EBI 公开 API 可复刻，但无 SKU 入口。 |
| `query_pdb` | 查 RCSB PDB 结构条目（标题、方法、分辨率） | structure-query-v1 | `src/lib/pipelines/real/runners/batch-i.ts (structure-query-v1) + src/lib/agent/biomni/registry.ts (NATIVE_IMPL.query_pdb)` | 部分复刻 | 只按 4 位 ID 取 entry 摘要，缺自然语言或结构化检索；RCSB API 可复刻。 |
| `query_pdb_identifiers` | 批量取 PDB 标识符的详情或文件 | structure-query-v1 | `src/lib/pipelines/real/runners/batch-i.ts (structure-query-v1)` | 部分复刻 | 可按 query.tsv 批量取 entry 摘要（≤8 条），但无 return_type/attributes/文件下载；RCSB 下载可复刻。 |
| `query_kegg` | 按关键词查 KEGG 通路或基因条目 |  | `src/lib/agent/biomni/registry.ts (NATIVE_IMPL.query_kegg)` | 部分复刻 | 只有 rest.kegg.jp/find/{db}/{q} 关键词检索，缺 LLM→endpoint 与 verbose；KEGG 有许可限制，技术可复刻。 |
| `query_stringdb` | 查 STRING 蛋白互作伙伴 |  | `src/lib/agent/biomni/registry.ts (NATIVE_IMPL.query_stringdb)` | 部分复刻 | 只取 interaction_partners TSV（species/limit），无网络图/图片与自然语言 endpoint；STRING 公开 API 可复刻。 |
| `query_clinvar` | 按基因或 UID 查 ClinVar 临床变异 | database-query-v1 | `src/lib/agent/biomni/registry.ts (NATIVE_IMPL.query_clinvar) + src/lib/pipelines/real/runners/database-query.ts (database-query-v1)` | 部分复刻 | 只支持 gene[gene] 检索或数字 UID esummary，缺自然语言→search_term/max_results；NCBI E-utilities 可复刻。 |
| `query_geo` | 查 NCBI GEO 数据集摘要 | database-query-v1 | `src/lib/agent/biomni/registry.ts (NATIVE_IMPL.query_geo) + src/lib/pipelines/real/runners/database-query.ts (database-query-v1)` | 部分复刻 | 只支持 GSE 号或数字 UID 的 esummary，缺关键词检索；可复刻。 |
| `query_dbsnp` | 按 rsID 查 dbSNP 变异信息 |  | `src/lib/agent/biomni/registry.ts (NATIVE_IMPL.query_dbsnp)` | 部分复刻 | 仅 rsID 取定位与频率摘要，缺 search_term/max_results；NCBI Variation API 可复刻。 |
| `query_openfda` | 查 openFDA 药品不良事件与标签相互作用 | pharmacology-admet-v1 | `src/lib/pipelines/real/runners/batch-i.ts (pharmacology-admet-v1)` | 部分复刻 | 只查 drug/event 计数与 drug/label 相互作用，缺通用 endpoint/search_params/count/skip；可复刻。 |
| `query_arxiv` | 检索 arXiv 预印本（标题、摘要） |  | `src/lib/agent/biomni/registry.ts (NATIVE_IMPL.query_arxiv)` | 部分复刻 | 对话内原生实现可用，但摘要截断 300 字符、无排序分页；literature-search-v1 明确拒绝 arXiv；公开 API 可复刻。 |
| `search_protocols` | 检索 protocols.io 公开实验方案 | protocols-lookup-v1 | `src/lib/pipelines/real/runners/batch-h.ts (protocols-lookup-v1)` | 部分复刻 | 只查仓库内 3 条离线卡片，protocols.io 需 access token 且被明确拒绝；外部 API+token。 |
| `query_scholar` | 检索 Google Scholar 首条结果 |  | `` | 明确拒绝 | literature-search-v1 明确拒绝 Scholar（只读 PubMed），无任何实现；抓取受反爬限制，不建议复刻。 |
| `query_iucn` | 查 IUCN 红色名录物种保护等级 |  | `` | 部分复刻 | 需 IUCN API token，仓库无凭证与调用；可复刻但依赖外部授权。 |
| `query_paleobiology` | 查古生物数据库 PBDB 记录 |  | `` | 部分复刻 | 未接 PBDB data1.2；公开 HTTP 可复刻。 |
| `query_jaspar` | 查 JASPAR 转录因子结合矩阵 |  | `` | 部分复刻 | 未接 JASPAR REST；tf-motif-v1 只做 IUPAC 扫描、不查库，语义不同；可复刻。 |
| `query_worms` | 查 WoRMS 海洋物种分类 |  | `` | 部分复刻 | 未接 WoRMS REST；公开 HTTP 可复刻。 |
| `query_cbioportal` | 查 cBioPortal 癌症基因组与临床数据 |  | `` | 部分复刻 | 未接 cBioPortal API；公开 REST 可复刻。 |
| `query_ucsc` | 查 UCSC 基因组浏览器序列与坐标 |  | `` | 部分复刻 | 未接 UCSC API；公开 HTTP 可复刻。 |
| `query_ensembl` | 查 Ensembl 基因组注释、序列与变异 |  | `` | 部分复刻 | 只有未挂载的 src/lib/bio-databases.ts Ensembl/BioMart 客户端，无工具或 SKU 入口；可复刻。 |
| `query_opentarget` | 查 Open Targets 靶点-疾病关联证据 |  | `` | 部分复刻 | 未接 GraphQL API；可复刻，需 GraphQL 客户端。 |
| `query_monarch` | 查 Monarch 基因-疾病-表型本体 |  | `` | 部分复刻 | 未接 Monarch v3 API；可复刻。 |
| `query_gwas_catalog` | 查 GWAS Catalog 关联研究 |  | `` | 部分复刻 | 未接 GWAS Catalog REST；gwas-v1 只做 summary statistics 质控，不能替代；可复刻。 |
| `query_gnomad` | 查 gnomAD 基因变异人群频率 |  | `` | 部分复刻 | 未接 gnomAD GraphQL；可复刻。 |
| `blast_sequence` | 用 NCBI BLAST 比对 DNA 或蛋白序列 |  | `` | 部分复刻 | 无 BLAST 客户端或远程提交；依赖外部算力与排队，可复刻但耗时长。 |
| `query_reactome` | 查 Reactome 通路并可下载通路图 |  | `` | 部分复刻 | 只有 enrichment-v1 的离线 reactome_lite GMT，不查 ContentService、不下通路图；可复刻。 |
| `query_regulomedb` | 查 RegulomeDB 调控变异 |  | `` | 部分复刻 | 未接 RegulomeDB API；可复刻。 |
| `query_pride` | 查 PRIDE 蛋白质组学质谱项目 |  | `` | 部分复刻 | 未接 PRIDE Archive API；可复刻。 |
| `query_gtopdb` | 查 Guide to PHARMACOLOGY 靶点与配体 |  | `` | 部分复刻 | 未接 GtoPdb 服务；可复刻。 |
| `query_remap` | 查 ReMap 转录因子结合位点 |  | `` | 部分复刻 | 未接 ReMap API；可复刻。 |
| `query_mpd` | 查小鼠表型数据库 MPD |  | `` | 部分复刻 | 未接 MPD API；可复刻。 |
| `query_emdb` | 查冷冻电镜 EMDB 图谱 |  | `` | 部分复刻 | 未接 EMDB API；可复刻。 |
| `query_synapse` | 查 Synapse 生物医学数据集与文件 |  | `` | 部分复刻 | 未接 Synapse REST 且需 SYNAPSE_AUTH_TOKEN；依赖外部授权。 |
| `query_pubchem` | 查 PubChem 化合物结构与性质 |  | `` | 部分复刻 | 未接 PUG-REST；可复刻。 |
| `query_chembl` | 查 ChEMBL 活性分子、靶点与标识符 |  | `` | 部分复刻 | 未接 ChEMBL REST；可复刻。 |
| `query_unichem` | 查 UniChem 化合物跨库标识映射 |  | `` | 部分复刻 | 未接 UniChem 2.0；可复刻。 |
| `query_clinicaltrials` | 查 ClinicalTrials.gov 试验注册信息 |  | `` | 部分复刻 | 未接 CT.gov API v2；可复刻。 |
| `query_dailymed` | 查 DailyMed 药品说明书 |  | `` | 部分复刻 | 未接 DailyMed REST；可复刻。 |
| `query_quickgo` | 查 QuickGO 的 GO 注释与本体 |  | `` | 部分复刻 | 未接 QuickGO API；可复刻。 |
| `query_encode` | 查 ENCODE 功能基因组实验与文件 |  | `` | 部分复刻 | 未接 ENCODE Portal API；可复刻。 |
| `region_to_ccre_screen` | 按基因组坐标取 ENCODE SCREEN cCRE |  | `` | 部分复刻 | 未接 cCRE 交集查询；enhancer-gene-v1 只按距离连基因，语义不同；需 ENCODE API。 |
| `get_genes_near_ccre` | 按 cCRE accession 取最近 k 个基因 |  | `` | 部分复刻 | 无 cCRE 邻近基因查询；可复刻，需 ENCODE 注释数据。 |
| `fetch_supplementary_info_from_doi` | 按 DOI 抓取论文补充材料并落盘 |  | `` | 部分复刻 | 无 DOI→出版社补充材料抓取；依赖外部网页与版权限制，可复刻但脆弱。 |
| `search_google` | 用 Google 搜索并返回格式化结果 |  | `` | 部分复刻 | 无 Google/CSE 调用；依赖外部搜索 API 与反爬，不建议直接复刻。 |
| `advanced_web_search_claude` | 由专用 agent 多轮联网搜索并给引用 |  | `` | 部分复刻 | 无多轮搜索 agent；依赖搜索后端与模型 API，可复刻但成本高。 |
| `get_protocol_details` | 按 protocol_id 取 protocols.io 方案详情 |  | `` | 明确拒绝 | 无按 ID 取元数据/步骤；需 protocols.io token，属外部授权依赖。 |
| `list_local_protocols` | 列出本地 Addgene/Thermo 方案文件 |  | `` | 部分复刻 | 未暴露上游 protocols 目录列表（文件已 vendored 在 upstream/biomni）；纯本地可复刻。 |
| `read_local_protocol` | 读取本地方案文件正文 |  | `` | 部分复刻 | 未读取 upstream/biomni/biomni/tool/protocols/*.txt；纯本地文件读取可复刻。 |

## rea-20261103

> 把 2026-11-02/03 的 8 份 REA 深挖报告（45-51 轮）逐条映射到 BioAgent 代码面，共 40 条结论。整体判断：平台侧证据的优势在「真实多步骤 run 的观测面」——80 task / 38 process / 59 个 process 级容器 / 472 文件 2.5GB / 5 键 Nextflow 报告包 / dag.dot 608 边，而 BioAgent 侧完全没有这一层（no pipeline DAG、no Nextflow 报告包、no process 级镜像、no 源码级 process 枚举）。BioAgent 的优势在「合同层与交付层」——生命周期六操作状态门禁（含 cancel 前置态、resume/resubmit 显式拒绝）、fail-closed 的 GPU 准入、交付 provenance v1 固定 schema（platformRevision / fileListSha256 / submitCommandSha256）、产物按内容哈希 sha256 双校验、确定性失败分类器 + postmortem、以及 PROTECTED_USER_CONFIG_KEYS 把平台域配置前移到提交前拦截；这些恰好补上平台侧「失败原因不可得 / 报告与 status 无关 / 目录是滞后快照 / 预签名 URL 会过期」的四类结构性缺口。真正的双向空白有三处：Range 断点续传、subworkflow 层级映射、以及 rnaseq 的 aligner/quantifier/UMI/rRNA/taxonomy 分支（BioAgent 只有 hisat2+featureCounts 一条路径，比平台实测的 45% 模块覆盖更窄）。rnaseq 侧的对应 SKU 是 bulk-rnaseq-fastq-v1。

| Biomni 工具 | 用途 | BioAgent SKU | 代码位置 | 状态 | 差距 |
|---|---|---|---|---|---|
| `缺口审计｜run 取消状态机（cancelled）` | 状态机只观察到 submitted/running/completed/failed，cancelled 从未出现，取消语义未被验证。 |  | `src/lib/hpc/jobs.ts; src/lib/hpc/lifecycle-contract.ts; src/app/api/jobs/[id]/route.ts` | 完全复刻 | BioAgent 显式建模 cancel 前置态（仅 queued/running）、幂等 cancelJob 与 cancel_requested 事件；但同样缺一次真实取消回放。 |
| `方法论修正｜空数组 ≠ 接口不存在` | 索引记录了累计 8 条方法论修正：空数组≠接口不存在、status≠数据可用性、最简样本≠平台能力上限、DAG 节点≠执行轨迹、process 名≠process 数。 |  | `src/lib/agent/runtime/run-report.ts` | 完全复刻 | BioAgent 在 run-report 层落地了同一条：截断或未核验必须显式标 limited 与 unverified 原因（includedEventSeq / capturedAt / cutoff），不能把空读成完整。 |
| `大配额资源档（16C/32G/12h）如实回显` | resources 字段如实回显申请的 16 CPU / 32 GB / 12 h / gpu=false，大配额可正常申请并生效。 | bulk-rnaseq-fastq-v1 | `src/lib/hpc/jobs.ts; src/lib/hpc/tianhe.ts` | 完全复刻 | BioAgent job 有 cpus/memMb/timeSec 三件套并写入 PROVENANCE.resources；但 SKU 默认档 8C/16G/1h，低于平台一次 16C/32G/12h 的量级。 |
| `provenance 不暴露 repository/revision/commit_id` | provenance.repository / revision / commit_id / container_engine 全为 null，只能靠 manifest_name + manifest_version 反推上游仓库与引擎。 |  | `src/lib/hpc/jobs.ts; src/lib/plan/platform-revision.ts` | 完全复刻 | BioAgent PROVENANCE.json 显式写入 platformRevision、fileListSha256、submitCommandSha256 与 schedulerExternalId，比平台更愿意留痕。 |
| `批量下载 token 不可独立使用` | bulk-download 的 token 脱离浏览器仍返回 401 Authentication required，必须页面 Cookie；token 只是授权凭证的一部分，不是独立下载凭据。 |  | `src/app/api/agent-runs/[id]/artifacts/archive/route.ts` | 完全复刻 | BioAgent 归档由服务端按 owner/run/project 三重校验后即时打 zip，不存在「凭证可分拆」的鉴权模型，跨域探测统一收敛为 artifact_not_found。 |
| `逐文件下载返回 JSON 包装的预签名 URL` | /results/{result_id}/download 返回 200 application/json 包着预签名 URL，不是 302 也不是文件流；拿到后 Node 直连该 URL 可正常下载。 |  | `src/app/api/agent-runs/[id]/artifacts/[artifactId]/route.ts` | 完全复刻 | BioAgent 直接流式返回字节并给 Content-Disposition + safeMediaType，少一跳签名 URL；代价是没有可外置的短时直链。 |
| `截断文件无任何标记，需 size 逐文件比对` | 浏览器中断留下 1460417303 / 1975066657 字节的 BAM，无 .crdownload、无标记，ls 完全看不出来，只能靠清单 size 比对发现。 |  | `src/lib/agent/runtime/artifact-storage.ts; src/lib/agent/runtime/artifact-archive.ts` | 完全复刻 | BioAgent 读取时同时校验 sizeBytes 与 sha256（不符返回 409 integrity_mismatch），归档逐条校验并生成 MANIFEST；比 size-only 比对更强。 |
| `results/tree 的 folder 前缀不一致` | folder 字段一半带 outputs/（outputs/multiqc/hisat2）、一半不带（reports），按统一规则裁前缀会丢 reports/ 下 5 个文件；正解是直接用 result_id 下载。 |  | `src/lib/agent/runtime/artifact.ts; src/lib/agent/runtime/artifact-storage.ts` | 完全复刻 | BioAgent 用 artifactId + 内容哈希 URI（biomni-artifact://sha256/...）定位，不依赖任何路径字符串拼接。 |
| `failed run 不暴露失败原因` | info 的字段全集里没有 error / error_message / failure_reason / exit_code；失败原因在 API 层完全不可见，这是真实能力边界而非接口 404。 |  | `src/lib/hpc/log-diagnosis.ts; src/lib/ops/postmortem.ts; src/app/api/jobs/[id]/postmortem/route.ts` | 完全复刻 | BioAgent 有 14 类确定性失败分类器（OOM/超时/资源/段错/容器/GPU/调度/磁盘/参数…）+ 可选 LLM 归因，且 Job.error 落库；差距是证据源不同（平台无日志可归因）。 |
| `failed run 的 logs/tasks/reports 全空` | 三条 failed run 的 /logs 返回 logs:[]、/tasks 返回 tasks:[]、/reports 返回 {}，全是 200 空体而非 404。 |  | `src/lib/hpc/execution-ledger.ts; src/lib/hpc/jobs.ts` | 完全复刻 | BioAgent 每次执行都写 executionLedger（phase/status/commandDigest/stdoutUri/stderrUri/checkReport），失败也留账；没有「失败即全空」的盲区。 |
| `info/reports/logs/tasks 四端点全 200` | 7 条 run 的四个端点全部 200；为空时返回体是 {"run_id":"...","reports":{}}（62 字节）而不是 404，此前把 200+空读成了「路径走不通」。 |  | `src/app/api/agent-runs/[id]/report/route.ts; src/app/api/agent-runs/[id]/artifacts/route.ts` | 完全复刻 | BioAgent 严格区分 404 run_not_found 与 200 空 artifacts 列表，不存在「空体被读成能力缺失」的语义模糊。 |
| `预签名 URL 有效期未计时（按记录 1 小时）` | reports 与文件下载都依赖预签名 URL，有效期按既有记录应为 1 小时，本次未计时；过期即不可取。 |  | `src/lib/agent/runtime/artifact-storage.ts; src/app/api/agent-runs/[id]/artifacts/[artifactId]/route.ts` | 完全复刻 | BioAgent 不签发预签名 URL，产物按内容哈希本地读取并校验；没有 URL 过期面，也没有「有效期未验证」的缺口。 |
| `早期 run 的 info 返回体更小（字段集随代际漂移）` | 早期 run 的 info 只有 1081–1705 字节，晚近 run 12257 字节，字段更少且不一致，schema 随 runner 代际漂移。 |  | `src/lib/hpc/jobs.ts` | 完全复刻 | BioAgent 的 PROVENANCE.json 固定 schema 字段 biomni.delivery-provenance/v1，字段集不随代际漂移。 |
| `rnaseq 全链路执行（80 task / 38 process / 59 分钟）` | nf-core/rnaseq 3.27.0 单次 run 完成 80 个 task、38 个唯一 process，走通 submitted→running→completed；8 样本并行段（FQ_LINT/FASTQC/TRIMGALORE/SALMON_QUANT 各 8 个 task）。 | bulk-rnaseq-fastq-v1 | `src/lib/pipelines/bulk-rnaseq-fastq.ts; src/lib/pipelines/nextflow.ts; control/internal/catalog/skus.json` | 部分复刻 | BioAgent 的 FASTQ 全流程是固定 3 步（fastp→HISAT2→featureCounts）单作业，没有 8 样本并行段，也没有 38 个 process 的调度面。 |
| `process 级容器 provenance（59 个镜像）` | 单 run 提供 59 个 process→镜像（58 ECR mirror + 1 wave），全部 sha256 固定摘要，推翻「仅 fetchngs 有 3 个容器」的旧判断。 |  | `src/lib/hpc/jobs.ts; src/lib/references/nextflow/preflight.ts` | 部分复刻 | BioAgent 只有作业级单个 runtime pin（sifPath/imageVersion/moduleName）+ 静态校验「每个 process 必须有 container 行」，拿不到 process→镜像的逐条映射。 |
| `结果规模 472 文件 / 2.5 GB / 多层目录` | 一次多步骤 pipeline 的正常量级是 472 文件、2.5 GB（最大单文件 1975 MB 的 BAM）；旧的「6 文件夹 + 5 文件」只是 fetchngs 规模。 |  | `src/app/api/agent-runs/[id]/artifacts/archive/route.ts; src/lib/agent/runtime/artifact-archive.ts` | 部分复刻 | BioAgent 归档有 too_many / too_large 硬预算（映射 400/413），撑不住 472 文件 / 2.5 GB 级别的整包下载。 |
| `resubmit 语义（新 run_id + 复用 nextflow 命名空间）` | resubmit 生成新 run_id，但 nextflow_run_name 与 nextflow_session_id 沿用源 run；且不继承中间产物（重提交后只活 14s，比源 run 更短）。 |  | `src/lib/hpc/lifecycle-contract.ts` | 部分复刻 | BioAgent 只做了状态门禁：resubmit 允许 failed/cancelled/completed，但注释明写「实际提交仍需独立验证」，没有血缘字段，也没有运行命名空间复用概念。 |
| `resubmitted_from 与 resume_count 是两个维度` | 前者标记血缘、后者标记是否走 -resume；resume_count=0 说明这次是重提交不是续跑，两者独立。 |  | `src/lib/hpc/lifecycle-contract.ts` | 部分复刻 | BioAgent 的 ResumeDecision 只有 operation + carryExternalId + reason，没有 resubmitted_from / resume_count 这类可落库计数的血缘字段。 |
| `静态 2062 容器 vs 真实 59 容器，无可比键` | 真实 run 的 image 被 ECR mirror 重写为 .../phylo-hpc-tools/nf-core-mirror@sha256:<digest>，上游镜像名被完全剥离，2062 与 59 之间没有可直接比对的字符串键。 |  | `src/lib/references/nextflow/preflight.ts` | 部分复刻 | BioAgent preflight 只校验「每个 process 有静态 container 行或有匹配的 withName 覆盖」，不校验镜像等于某个索引值，也不落 process→镜像表。 |
| `「平台实际使用 51 个模块」这个旧数字应废弃` | 51 来自 10 条 pipeline DAG 去重，而 DAG 是模板；正确口径是所有真实 run 的唯一 process 路径去重（仅 rnaseq 一条就贡献 38 个）。 |  | `control/internal/catalog/skus.json; src/lib/pipelines/real/registry.ts` | 部分复刻 | BioAgent 的等价口径是 68 条 SKU 目录 + 64 个 real runner，但同样没有 run 级 process 去重统计，也没有「目录条目 vs 真实跑过」的对照。 |
| `平台目录是 98.2% 的上游快照，不是实时视图` | 2088 / 2126 modules、123 / 125 subworkflows，覆盖率 98.2% / 98.4%；平台目录只有 1 个失效条目。 |  | `src/lib/references/nextflow/nf-core.ts` | 部分复刻 | BioAgent 索引只有 14 条，覆盖率远低于 98.2%；但它如实标 commit:null / pinState:unpinned，不冒充权威清单。 |
| `115 个 process 名只对应 80 个模块` | rnaseq 3.27.0 声明 115 个 process 名（含 include { X as Y } 别名），去重后 80 个模块；16 个别名族（untar ×10、gunzip ×7、fq/lint ×4、fastqc ×3…）撑起差额。 |  | `src/lib/references/nextflow/preflight.ts` | 部分复刻 | BioAgent 的 preflight 用 PROCESS_DEF 正则抽真实 process 声明名，能拿到进程名与 container 覆盖，但没有别名归一化，也没有模块去重口径。 |
| `4 处 process 名记录不准，需先做名字归一化` | BAM_STATS_SAMTOOLS 记的其实是 subworkflow 名；BEDTOOLS_GENOMECOV / DESEQ2_QC 的别名后缀被截；RSEQC_INFERENCEEXP 是 RSEQC_INFEREXPERIMENT 拼写压缩。 |  | `src/lib/references/nextflow/preflight.ts` | 部分复刻 | BioAgent 只做词法抽取，不区分「subworkflow 名 vs process 名」，不补别名后缀，也不做拼写归一，同样会把 process 数数错。 |
| `报告可用性与 run status 无关` | 同为 completed，ff022398/589ab090 是 0 键，e977ef34/7fc66f0c 是 5 键；判据指向执行路径/runner 代际而非状态，故不能用 status 判断报告可用性。 |  | `src/lib/agent/runtime/run-report.ts` | 部分复刻 | BioAgent 的报告完全由 DB 事件 + 产物推导，不存在代际差异；但也因此拿不到 Nextflow 自己落的 report/timeline/trace。 |
| `缺口审计｜GPU 通道从未验证` | 2026-11-03 索引把 GPU 通道列为未覆盖：gpu_process_labels 恒空，7 条 run 全是 gpu=false，GPU 能力只存在于组件目录里。 | protein-design-v1 | `src/lib/pipelines/real/gpu-weight-ids.ts; src/lib/hpc/lifecycle-contract.ts; src/lib/hpc/prod-offhost.ts` | 明确拒绝 | BioAgent 用 isGpuWeightSku + admitGpuRequirement 显式拒绝（绝不回退 ft_test/mt_test、绝不返回占位成功），但同样没有一次真实 GPU run；两侧都只有静态声明。 |
| `缺口审计｜resume（-resume 续跑）` | resume_count 全为 0，续跑路径从未走通，索引标为未覆盖。 | bulk-rnaseq-fastq-v1 | `src/lib/pipelines/nextflow.ts; src/lib/hpc/lifecycle-contract.ts` | 明确拒绝 | nextflowRunCommand 能拼 -resume，但 decideResumeOrResubmit 对 resume 直接返回拒绝理由「续跑运行器与缓存验证尚未接入」；两侧结论一致但都只是未验证。 |
| `failed run 都是无 pipeline 的空提交` | 三条 failed 全部 pipeline_url=null、revision=null、params 为 null 或 {}、资源 2C/4G/1h；失败发生在绑定 pipeline 之前，所以 tasks=0 而不是调度失败。 |  | `src/app/api/agent-runs/route.ts; src/lib/agent/runtime/preflight.ts` | 明确拒绝 | BioAgent 提交前强制 plan.status==='locked' + freezeRuntimeSubmission + reviewRuntimePlan + hashPlanInputs，缺 pipeline 的空提交进不来。 |
| `快照时点早于 2026-10-13（滞后至少 20 天）` | 缺失模块最早加入 2026-10-13（dexseq/count、kivvi），ea-utils→eautils 改名 2026-10-21 未生效；两条独立证据交叉收敛到同一时点。 |  | `src/lib/references/nextflow/nf-core.ts` | 明确拒绝 | BioAgent 不记录索引快照时点、也没有 freshness 探测；只声明「离线、不伪造 SHA」，代价是无法回答「这份索引有多旧」。 |
| `目录反查可用性会同时产生假阴与假阳` | 39 个上游已有但目录没有、1 个目录有但上游已改名；真实可用集合应以实际 run 的 process 路径为准，目录只能当「策展过的集合」读。 |  | `src/lib/references/nextflow/nf-core.ts` | 明确拒绝 | BioAgent 用 sourceVerification:'unverified' + 「suggestion, not a mandate」把这条写成显式契约，但检索命中率天然比 98.2% 的目录低得多。 |
| `未覆盖分支是否真可跑未验证（参数白名单）` | 51 轮只证明源码里有那些 process，未验证 45% 之外的分支在平台上是否真的可跑——可能被平台参数白名单挡住。 |  | `src/lib/references/nextflow/preflight.ts; src/lib/references/nextflow/submit-bundle.ts` | 明确拒绝 | BioAgent 反过来把平台域配置写成 PROTECTED_USER_CONFIG_KEYS（executor/queue/wave/fusion/workDir/errorStrategy…），用户 config 一提到就拒绝——白名单问题被前移到提交前。 |
| `缺口审计｜subworkflow 层级映射` | 只做了 module 层映射，BAM_MARKDUPLICATES_PICARD 等 subworkflow 未验证（平台 123 个 subworkflow / 514 include 边）。 |  | `src/lib/references/nextflow/nf-core.ts` | 未实现 | BioAgent 离线组件索引只有 2 条 subworkflow，且没有任何 subworkflow→module 的展开或映射逻辑。 |
| `Range 断点续传（206 Partial Content）` | 预签名 URL 支持 Range: bytes=<当前长度>-，截断的 BAM 原地补 202312354 字节，无需整文件重下 1.4 GB。 |  | `` | 未实现 | BioAgent 的 artifact / archive 下载都不支持 Range，也没有断点续传，也没有「本地已存在文件比远端短」的识别与补齐。 |
| `process → 模块目录映射 33/34（97%）` | rnaseq 真实跑的 34 个可命名 process 里 33 个能映射回公共目录（订正后），说明平台执行的确实是原版 nf-core 模块，没被私有 fork 替换。 |  | `src/lib/references/nextflow/nf-core.ts` | 未实现 | BioAgent 离线组件索引只有 14 条（10 module / 2 subworkflow / 2 pipeline），完全没有 process 名→module 路径的映射表。 |
| `custom/* 命名空间有 27 个已被提升的本地工具` | nf-core 会把部分 pipeline 本地模块提升到 custom/ 发布（gtffilter、tx2gene、collectstats、dumpsoftwareversions…），所以「2211 个组件不含本地工具」的说法要改。 |  | `src/lib/references/nextflow/nf-core.ts` | 未实现 | BioAgent 索引里没有任何 custom/* 条目；自定义步骤只用生成的 STEP_n process 表达，不进索引也不可检索。 |
| `平台 DAG 是能力模板，不是执行轨迹` | 目录 DAG 18 节点 / 26 边，真实 run 38 个 process，差 2.1 倍；单是 aligner 一个参数就把 1 个 DAG 节点换成 HISAT2_BUILD/EXTRACTSPLICESITES/ALIGN 三件套。 |  | `src/lib/workbench/dag-machine.ts` | 未实现 | BioAgent 的 dag-machine 是 workbench 的 GPU 档位与可追溯性断言状态机，不是 pipeline DAG；引擎不产出任何执行图。 |
| `唯一幽灵条目是改名残留 ea-utils/gtf2bed` | 平台仍有 ea-utils/gtf2bed，上游已改名 eautils/；说明平台目录同步是「增量追加、不回头清理」，新模块进不来、旧名字也不会删。 |  | `` | 未实现 | BioAgent 索引既无该条目也无改名跟踪，无法区分「目录有上游无」与「上游改名」两种情况。 |
| `模块级覆盖率仅 45%（36/80）` | 一次 hisat2 + salmon + 8 样本的 run 只走通不到一半模块面；剩余 55% 分布在 star/bowtie2/sentieon/rsem/UMI/rRNA/分类学/下游汇总等配置分支。 | bulk-rnaseq-fastq-v1 | `src/lib/pipelines/nextflow.ts; src/lib/pipelines/bulk-rnaseq-fastq.ts` | 未实现 | BioAgent 只有 hisat2 + featureCounts 一条路径，没有 aligner / quantifier / with_umi / remove_ribo_rna / taxonomy 分支选择，覆盖面比平台实测的 45% 更窄。 |
| `modules/local 只有 3 个且从未提升` | rnaseq 3.27.0 的 modules/local 只有 deseq2_qc、preprocess_transcripts_fasta_gencode、star_genomeparams_upgrade，三者都未被提升为公共模块。 |  | `src/lib/pipelines/nextflow.ts` | 未实现 | BioAgent 引擎没有 modules/local 概念，自定义步骤一律生成 STEP_n process 写进同一份 main.nf，无法表达「本地模块 vs 公共模块」的分层。 |
| `报告包 5 键（report/timeline/dag.dot/trace.txt/nextflow.log）` | 命中时返回 5 键，值为 S3 预签名 URL：Nextflow Workflow Report、Timeline、完整 DAG、逐 task trace、完整 nextflow.log（rnaseq 共 160 行）。 |  | `src/lib/agent/runtime/run-report.ts; src/app/api/agent-runs/[id]/report/route.ts` | 未实现 | BioAgent 没有 Nextflow 报告包；只有自建 run-report（事件流 + 产物清单，JSON 与 HTML 同源），不带 Nextflow 侧的执行视图。 |
| `DAG 的载体是 dag.dot（97797 字节 / 608 边）` | DAG 以 Graphviz 文本随报告包落盘，可完整还原执行图；没有独立 JSON DAG 端点，这是载体不同而不是能力缺失。 |  | `` | 未实现 | BioAgent 既不产出也不解析 Graphviz DAG，没有任何执行图产物，连载体都没有。 |

## chem-pharma

> chem-pharma 域共 34 个 Biomni 工具（pharmacology 25、biochemistry 6、biophysics 3）。BioAgent 68 个 SKU 中真正落域的 runner 只有 5 条：structure-query-v1（只读 PDB/AlphaFold 查询）、pharmacology-admet-v1（openFDA 不良事件 Top 计数 + label 相互作用首段）、enzyme-kinetics-v1（米氏方程拟合）、methylation-v1（两组 CpG 差异甲基化 Welch+BH）、bioimaging-seg-v1（≤64×64 强度表阈值原型）。逐工具对照：full 0、partial 7、fail-closed 8、missing 19。对接、ADMET 预测、结合亲和力、图像定量四类因依赖 Docker+GPU 或图像栈，BioAgent 以明确抛错拒绝且不写占位值；DDInter 系列、MIRD 剂量、ITC/CD、TxGNN、TGI 等 19 项完全缺失，其中约半数（TGI、制剂稳定性、VCOG 分级、理化性质、RNA 结构特征、ITC、CD、蛋白酶动力学细节）是纯数值/规则计算可在天河复刻，其余依赖数据湖（DDInter、TxGNN）、外部 API（IUPred2A、openFDA enforcement）或外部程序（Vina、AutoSite、MUSCLE）。upstream-map.ts 把所有 34 项都标成 shipped 并指向某个 SKU，但多数只是接口挂载，不是语义实现。

| Biomni 工具 | 用途 | BioAgent SKU | 代码位置 | 状态 | 差距 |
|---|---|---|---|---|---|
| `perform_mwas_cyp2c19_metabolizer_status` | 对 CpG 甲基化 beta 矩阵做 MWAS，找与 CYP2C19 代谢型显著相关的位点，可加协变量。 | methylation-v1 | `src/lib/pipelines/real/runners/ngs.ts:282 methylationRunner` | 部分复刻 | methylation-v1 只做两组 Welch 加 BH 与 500 bp 合并，不吃代谢型分组与协变量、不做回归系数；把逐 CpG 线性模型加进天河 runner 即可复刻。 |
| `analyze_pixel_distribution` | 统计电泳或免疫印迹灰度图的像素强度分布、分位数与亮度直方图，用于选阈值。 | bioimaging-seg-v1 | `src/lib/pipelines/real/runners/batch-k.ts:118 bioimagingSegRunner` | 部分复刻 | 该 runner 只接受 ≤64×64 的 image.tsv 给 min/max/mean/median 与前景占比，不解码 PNG/TIFF、无分位数与直方图；补图像解码（skimage/OpenCV）即可复刻。 |
| `query_drug_interactions` | 从 DDInter 库查询多药两两相互作用、作用机制与严重度分级。 | pharmacology-admet-v1 | `src/lib/pipelines/real/runners/batch-i.ts:273 pharmacologyAdmetRunner` | 部分复刻 | 只用 openFDA label 的 drug_interactions 首段（source=ddi，limit 1），没有两两配对矩阵、严重度与类型过滤；DDInter 全库需数据湖。 |
| `query_fda_adverse_events` | 查 openFDA 不良事件报告，支持按日期区间、严重度与结局过滤并限制返回条数。 | pharmacology-admet-v1 | `src/lib/pipelines/real/runners/batch-i.ts:273 pharmacologyAdmetRunner` | 部分复刻 | 只取按药物名的 Top-5 反应计数（count 端点），date_range/severity_filter/outcome_filter/limit 全部忽略；纯 openFDA HTTP 调用，补参数即可复刻。 |
| `get_fda_drug_label_info` | 取 FDA 说明书中的适应症、禁忌、警告与用法用量等章节。 | pharmacology-admet-v1 | `src/lib/pipelines/real/runners/batch-i.ts:273 pharmacologyAdmetRunner` | 部分复刻 | 只取 drug/label 的 drug_interactions 首段，sections 参数与 indications/contraindications/warnings 未取；按章节取值可复刻。 |
| `analyze_protease_kinetics` | 由荧光肽裂解的时间曲线拟合米氏动力学，得 Km、Vmax、kcat。 | enzyme-kinetics-v1 | `src/lib/pipelines/real/runners/sequence.ts:47 kineticsRunner` | 部分复刻 | 只接受已算好的 substrate/velocity 两列做 MM 拟合，不从时间曲线取初速度、不结合酶浓度算 kcat、不出图；线性段提取加 MM 拟合可复刻。 |
| `analyze_enzyme_kinetics_assay` | 体外酶动力学试验：拟合底物-速度曲线并分析调节剂的剂量依赖效应。 | enzyme-kinetics-v1 | `src/lib/pipelines/real/runners/sequence.ts:47 kineticsRunner` | 部分复刻 | 只有 MM 拟合与 R²，没有调节剂/抑制模型（竞争、非竞争）与剂量-反应曲线，limitations 已声明；在天河补抑制模型可复刻。 |
| `run_diffdock_with_smiles` | 用 Docker 容器内的 DiffDock 把蛋白 PDB 与配体 SMILES 做盲对接，输出构象与置信度并写入指定目录。 | structure-query-v1 | `src/lib/pipelines/real/runners/batch-i.ts:248 structureQueryRunner` | 部分复刻 | DiffDock 需 rbgcsail/diffdock 镜像加 GPU，BioAgent 的 requestsDocking 命中 vina/diffdock 即抛错拒绝，不返回占位姿势；依赖外部镜像与 GPU，当前不可复刻。 |
| `docking_autodock_vina` | 用 AutoDock Vina 在给定对接盒中心与尺寸下计算小分子与受体蛋白的结合自由能。 | structure-query-v1 | `src/lib/pipelines/real/runners/batch-i.ts:248 structureQueryRunner` | 部分复刻 | 需 vina 二进制与 PDBQT 转换工具（Meeko/OpenBabel），BioAgent 声明没有对接引擎并明确失败；依赖外部程序，可在天河 CPU 分区复刻但本期没有。 |
| `run_autosite` | 用 AutoSite 扫描 PDB 表面识别潜在结合口袋并给出位点评分。 | structure-query-v1 | `src/lib/pipelines/real/runners/batch-i.ts:248 structureQueryRunner` | 部分复刻 | 需 prepare_receptor 与 autosite 可执行文件，BioAgent 只做 PDB/AlphaFold 只读查询并明确拒绝口袋预测；外部二进制依赖，可复刻但不能在进程内做。 |
| `predict_admet_properties` | 用 DeepPurpose 预训练模型预测 SMILES 列表的吸收、分布、代谢、排泄与毒性性质。 | pharmacology-admet-v1 | `src/lib/pipelines/real/runners/batch-i.ts:273 pharmacologyAdmetRunner` | 部分复刻 | requestsLocalAdmetModel 命中 admet/chemprop/herg 即明确抛错，不返回吸收或毒性数值；需 DeepPurpose 权重与 GPU，属 fail-closed 而非复刻。 |
| `find_roi_from_image` | 用阈值加 blob 检测从印迹图像定位条带 ROI，输出标注图与坐标列表。 | bioimaging-seg-v1 | `src/lib/pipelines/real/runners/batch-k.ts:118 bioimagingSegRunner` | 部分复刻 | 无 blob/轮廓检测与标注图，png/tif 图像输入被明确拒绝且不调用 Cellpose/StarDist；需 skimage 形态学可复刻，当前是 fail-closed。 |
| `analyze_western_blot` | 对 western blot 图像做光密度定量，并用内参蛋白归一化给出相对表达量。 | bioimaging-seg-v1 | `src/lib/pipelines/real/runners/batch-k.ts:118 bioimagingSegRunner` | 部分复刻 | 不读印迹图像、无 ROI 积分与内参归一，图像文件被拒绝（不加载 GPU 权重）；需图像处理栈，可在天河复刻但 1.9 GB 生产机不做。 |
| `analyze_cell_morphology_and_cytoskeleton` | 从荧光显微图像分割细胞并量化细胞形态与细胞骨架组织。 | bioimaging-seg-v1 | `src/lib/pipelines/real/runners/batch-k.ts:118 bioimagingSegRunner` | 部分复刻 | 无图像分割与形态学测量，图像文件被拒且不调用 Cellpose/StarDist/nnU-Net；需 skimage/OpenCV 特征提取，可复刻但在生产机不做。 |
| `analyze_tissue_deformation_flow` | 由显微图像序列用光流或粒子图像测速量化组织形变与运动场。 | bioimaging-seg-v1 | `src/lib/pipelines/real/runners/batch-k.ts:10 BLOCKED_IMAGING 与 :118 runner` | 部分复刻 | runner 明确拒绝 registration/rigid/affine/deformable 且不解析图像序列，无光流与 PIV；需 OpenCV 光流或 PIV 库可复刻。 |
| `retrieve_topk_repurposing_drugs_from_disease_txgnn` | 用 TxGNN 模型按疾病名检索 Top-k 药物重定位候选及预测分数。 |  | `` | 部分复刻 | 需 txgnn_prediction.pkl 与 txgnn_name_mapping.pkl 数据湖加 PyTorch，BioAgent 无数据湖也无该模型，未复刻；依赖数据湖与 GPU。 |
| `predict_binding_affinity_protein_1d_sequence` | 用 DeepPurpose 深度学习模型预测小分子与一维蛋白序列之间的结合亲和力。 |  | `` | 部分复刻 | upstream-map 把它挂到 structure-query-v1，但该 runner 只查 PDB/AlphaFold、无亲和力模型；需 DeepPurpose 权重与 GPU，可在天河 GPU 分区复刻。 |
| `analyze_accelerated_stability_of_pharmaceutical_formulations` | 模拟制剂在加速储存条件（温度、湿度）与时间点下的降解曲线与稳定性结论。 |  | `` | 部分复刻 | 属 Arrhenius 加一阶降解的纯数值计算，可复刻；BioAgent 无制剂稳定性 SKU，upstream-map 误挂到 pharmacology-admet-v1。 |
| `run_3d_chondrogenic_aggregate_assay` | 生成 3D 软骨聚集培养评价化合物成软骨效应的实验方案与时间表。 |  | `services/biomni-worker/offline_tools.py#run_3d_chondrogenic_aggregate_assay` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `grade_adverse_events_using_vcog_ctcae` | 按 VCOG-CTCAE 标准对动物试验临床数据做不良事件分级、监测与汇总。 |  | `` | 部分复刻 | 分级是规则表加 CSV 聚合并输出报告，可复刻；BioAgent 无对应 SKU，也不算药物安全查询能力。 |
| `analyze_radiolabeled_antibody_biodistribution` | 由各组织 %IA/g 时间点数据计算放射标记抗体的生物分布与 PK 轮廓。 |  | `` | 部分复刻 | 时间-活度曲线积分与组织归一可复刻，但 BioAgent 无 PK/生物分布 SKU（physiology-v1 只做余弦节律与方差分析）。 |
| `estimate_alpha_particle_radiotherapy_dosimetry` | 按 MIRD 方案由器官时间-活度数据估计 α 核素放疗对肿瘤与正常器官的吸收剂量。 |  | `` | 部分复刻 | 需核素物理参数与 S 因子表再做时间积分，属可复刻的数值计算；BioAgent 无剂量学 SKU，S 因子库也未入库。 |
| `calculate_physicochemical_properties` | 由 SMILES 计算分子量、logP、TPSA、氢键供受体数等类药性理化指标。 |  | `` | 部分复刻 | RDKit 描述符在进程内即可复刻，但 BioAgent 没有解析 SMILES 的 SKU，连分子式都算不出；不依赖外部 API。 |
| `analyze_xenograft_tumor_growth_inhibition` | 分析异种移植瘤体积数据，计算 TGI、组间差异与个体生长曲线。 |  | `` | 部分复刻 | 属表级统计（TGI、组间检验、生长曲线），可复刻；BioAgent 的统计库有 Welch/ANOVA/BH 但无肿瘤生长抑制 SKU。 |
| `check_drug_combination_safety` | 评估多药组合的整体安全性、风险等级并给出临床处置建议。 |  | `` | 部分复刻 | 无组合矩阵、风险分级与处置建议，仅能取单药 label 文本；依赖 DDInter 数据湖，可从现有 ddi 查询扩展复刻。 |
| `analyze_interaction_mechanisms` | 针对指定两药给出相互作用机制细节与临床意义评估。 |  | `` | 部分复刻 | 无两药配对机制分析；依赖 DDInter 数据湖的机制字段，属可复刻但需数据。 |
| `find_alternative_drugs_ddinter` | 在 DDInter 中检索不与禁忌药相互作用、可安全替代的同类药物。 |  | `` | 部分复刻 | 无治疗类别索引与替代药检索逻辑；依赖 DDInter 数据湖与药物注册表，BioAgent 未建。 |
| `check_fda_drug_recalls` | 查 FDA 药品召回与执法行动，可按召回分级与日期过滤。 |  | `` | 部分复刻 | 未接 openFDA drug/enforcement 端点，白名单只有 drug/event 与 drug/label；纯 HTTP 可复刻，无数据湖依赖。 |
| `analyze_fda_safety_signals` | 跨多药对比不良事件分布，用阈值做安全信号检测（PRR/ROR 类）。 |  | `` | 部分复刻 | 无多药对比与信号统计量，只回单药 Top-5 计数；需多次 openFDA 聚合加比例失衡分析，可复刻。 |
| `analyze_circular_dichroism_spectra` | 解析圆二色谱数据，得到蛋白或核酸二级结构组成与热变性 Tm。 |  | `services/biomni-worker/offline_tools.py#analyze_circular_dichroism_spectra` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `analyze_rna_secondary_structure_features` | 由 dot-bracket 表示计算 RNA 二级结构的配对、茎环、自由能等数值特征。 |  | `services/biomni-worker/offline_tools.py#analyze_rna_secondary_structure_features` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `analyze_itc_binding_thermodynamics` | 拟合等温滴定量热数据，得 Kd、ΔH、ΔS 与结合化学计量比。 |  | `` | 部分复刻 | 需注射热积分加结合模型全局拟合，可复刻（现有 nelderMead/曲线拟合够用），但 enzyme-kinetics-v1 明确不含 ITC，无其他 SKU。 |
| `analyze_protein_conservation` | 做多序列比对与系统发生分析，识别蛋白的保守区域。 |  | `` | 部分复刻 | 需 MUSCLE/Clustal 外部比对程序与 Biopython 建树，BioAgent 的 proteomics-v1 只做差异丰度；外部程序依赖，可复刻但未接。 |
| `predict_protein_disorder_regions` | 用 IUPred2A 逐残基预测蛋白内在无序区，并按阈值标注区段。 |  | `` | 部分复刻 | upstream 实现是调用 iupred2a.elte.hu Web 服务，属外部 API 依赖；本地算法或服务均可复刻，但 BioAgent 的 structure-query-v1 只查 PDB/AlphaFold。 |

## micro-imm-phys

> Biomni 的 micro-imm-phys 实际是三个域文件：microbiology.py 12 个、immunology.py 10 个、physiology.py 11 个，共 33 个工具。BioAgent 侧没有同名域聚合：control/internal/catalog/skus.json 的 68 个 SKU 中，这 33 个工具在 src/lib/pipelines/upstream-map.ts 里被批量映射到少数几个进程内 runner（bacterial-genome-v1、immunology-assay-v1、physiology-v1；影像类实际只有 pathology-image-v1 与 bioimaging-seg-v1 能承接），但映射不等于语义等价。逐工具核对 runner 实现后：无一个 full；partial 11 个（微生物 3、免疫 6、生理 2），做法一致——把输入降级为已导出的数值表，再跑 Welch / Mann-Whitney / Kruskal / 四参数 logistic / 阈值统计；fail-closed 3 个（Prokka 基因组注释、Cellpose 深度学习分割、ATAC 的 MACS2 峰调用），代码明确点名并拒绝这些外部工具；missing 19 个，集中在三类：ODE 与随机模拟（logistic 生长、gLV、Gillespie、甲状腺药代）、影像处理（MRI 三维重建、ADC、纤毛 FFT、共定位、菌落 CV）、湿实验流程模拟（免疫细胞分离、细胞周期时相、流动追踪）。因此该域的真实差距是「仿真 + 影像」两类能力，多数可用纯 CPU 数值代码复刻，少数依赖图像解码/视频解码、GPU 权重，或微生物基因组注释数据库（数据湖）。

| Biomni 工具 | 用途 | BioAgent SKU | 代码位置 | 状态 | 差距 |
|---|---|---|---|---|---|
| `count_bacterial_colonies` | 对琼脂平板图像做计算机视觉菌落计数，并按稀释倍数与平板面积折算。 | bacterial-genome-v1 | `src/lib/pipelines/real/runners/longtail.ts:216` + `services/biomni-worker/offline_tools.py#count_bacterial_colonies` | 部分复刻 | 精确 fail-closed 条目：依赖缺失按上游错误语义失败，不返回占位。 |
| `model_bacterial_growth_dynamics` | 用常微分方程模拟细菌种群随时间的增长（含增长率、清除率与生态位上限）。 | bacterial-genome-v1 | `src/lib/pipelines/real/runners/longtail.ts:172` | 部分复刻 | 只对实测 OD 表做 log2 线性回归给倍增时间，没有 logistic ODE、清除率与生态位参数仿真；ODE 可复刻（RK4），纯 CPU。 |
| `segment_and_analyze_microbial_cells` | 从荧光显微图像自动分割微生物细胞，并量化面积、长短轴等形态指标。 | bioimaging-seg-v1 | `src/lib/pipelines/real/runners/batch-k.ts:118` | 部分复刻 | 仅对不超过 64×64 的数值强度表做阈值原型并统计前景占比，没有连通域标记与单细胞形态量；连通域与形态学可复刻，但图像解码与分割质量需额外依赖。 |
| `analyze_bacterial_growth_curve` | 由生长曲线的时点与 OD 值求倍增时间、生长速率与延滞期。 | bacterial-genome-v1 | `src/lib/pipelines/real/runners/longtail.ts:172` | 部分复刻 | 只输出倍增时间与时间点数，缺生长速率、延滞期与拟合 R²，且强制要求 sample 列；可复刻。 |
| `analyze_cfse_cell_proliferation` | 解析 CFSE 标记的流式 FCS 数据，拟合分裂峰并量化细胞增殖。 | flow-cyto-v1 | `src/lib/pipelines/real/runners/matrix.ts:288` | 部分复刻 | 明确「不解析 FCS 二进制」，只对已导出事件表做 k-means 分群；缺 FCS 解析、分裂峰拟合与增殖指数，FCS 解析与峰拟合可复刻。 |
| `analyze_cytokine_production_in_cd4_tcells` | 比较多种刺激条件下 CD4+ T 细胞的 IFN-γ / IL-17 阳性率。 | immunology-assay-v1 | `src/lib/pipelines/real/runners/matrix.ts:380` | 部分复刻 | 需先把各刺激条件的阳性率导成 assay.tsv，再做 Welch / Mann-Whitney / Kruskal；无 FCS 门控与刺激条件配对，门控可复刻但依赖 FCS 解析。 |
| `analyze_ebv_antibody_titers` | 用 ELISA 标准曲线把 OD 换算成 EBV 各抗原（VCA/EA/EBNA1）抗体滴度并分组。 | immunology-assay-v1 | `src/lib/pipelines/real/runners/matrix.ts:335` | 部分复刻 | 有标准品四参数 logistic 与 OD 反解浓度，但只有单曲线，不区分 VCA/EA/EBNA1 六种抗体，也不做样本元数据分组；可复刻，纯数值。 |
| `analyze_cns_lesion_histology` | 对 CNS 病灶切片图像量化免疫浸润、脱髓鞘面积与组织损伤。 | pathology-image-v1 | `src/lib/pipelines/real/runners/batch-j.ts:274` | 部分复刻 | upstream-map 记的是 immunology-assay-v1，实际只有 pathology-image-v1 能算：把已二值化的不超过 256×256 数值 mask 或区域测量表统计阳性比例，不读图像、不区分 H&E/LFB/IHC；染色分解可复刻，但需图像解码。 |
| `analyze_immunohistochemistry_image` | 对免疫组化染色切片图像量化蛋白表达强度与空间分布。 | pathology-image-v1 | `src/lib/pipelines/real/runners/batch-j.ts:274` | 部分复刻 | 只统计数值 mask 的阳性像素占比或区域均值/极值，没有 DAB 光密度与空间分布指标，且拒收图像文件；LAB 反卷积可复刻，需图像解码。 |
| `perform_cosinor_analysis` | 对生理时间序列做余弦节律（cosinor）分析，估计中值、振幅与相位。 | physiology-v1 | `src/lib/pipelines/real/runners/light-extra.ts:11` + `services/biomni-worker/offline_tools.py#perform_cosinor_analysis` | 部分复刻 | A1 离线镜像是上游酶表的子集（34 酶 / 17 常用酶），非完整 REBASE 目录。 |
| `quantify_amyloid_beta_plaques` | 对脑组织图像检测并量化 β-淀粉样斑块（阈值、最小斑块面积、斑块计数）。 | pathology-image-v1 | `src/lib/pipelines/real/runners/batch-j.ts:274` | 部分复刻 | 只能对已二值化的不超过 256×256 数值 mask 统计阳性像素占比，没有 otsu/adaptive/manual 阈值、连通域斑块计数与最小面积过滤，且拒收图像；可复刻。 |
| `annotate_bacterial_genome` | 用 Prokka 注释细菌基因组的基因、蛋白与功能元件。 | bacterial-genome-v1 | `src/lib/pipelines/real/runners/longtail.ts:170` + `services/biomni-worker/offline_tools.py#annotate_bacterial_genome` | 部分复刻 | 精确 fail-closed 条目：依赖缺失按上游错误语义失败，不返回占位。 |
| `segment_cells_with_deep_learning` | 调用 Cellpose/Omnipose 预训练模型对荧光显微图像做深度学习细胞分割。 | bioimaging-seg-v1 | `src/lib/pipelines/real/runners/batch-k.ts:15` | 部分复刻 | BLOCKED_IMAGING 明确点名 cellpose 并拒绝加载任何权重，设了权重路径也失败；等价需 GPU 与 Cellpose/Omnipose 权重（模型下载）。 |
| `analyze_atac_seq_differential_accessibility` | 对处理与对照的 ATAC-seq BAM 用 MACS2 做峰调用，再比较差异染色质可及性。 | atac-bulk-v1 | `src/lib/pipelines/real/runners/ngs.ts:230` | 部分复刻 | 传 BAM 会因「不调用 MACS2、不比对 FASTQ」被明确拒绝；只对已 callpeak 的 peak×样本计数做 Welch + BH，差异半段可用，峰调用仍需 MACS2。 |
| `optimize_anaerobic_digestion_process` | 优化厌氧消化的工艺条件，以最大化 VFA 产量或甲烷产率（支持 RSM 与遗传算法）。 |  | `` | 部分复刻 | 没有厌氧消化产气/产酸模型，也没有 RSM 或遗传算法优化器；属纯表运算，可复刻，不依赖外部 API。 |
| `analyze_arsenic_speciation_hplc_icpms` | 按 HPLC-ICP-MS 的保留时间与信号强度解析液体样品的砷形态并做标准曲线定量。 |  | `services/biomni-worker/offline_tools.py#analyze_arsenic_speciation_hplc_icpms` | 部分复刻 | A1 离线镜像是上游酶表的子集（34 酶 / 17 常用酶），非完整 REBASE 目录。 |
| `enumerate_bacterial_cfu_by_serial_dilution` | 用系列稀释与点滴平板法推算初始菌液的 CFU/mL。 | bacterial-genome-v1 | `` | 部分复刻 | 没有稀释序列、点滴体积与 CFU/mL 计数公式；纯公式与 CSV 输出即可复刻。 |
| `quantify_biofilm_biomass_crystal_violet` | 用结晶紫染色的 OD 读数扣除阴性对照后量化生物膜生物量。 | bacterial-genome-v1 | `services/biomni-worker/offline_tools.py#quantify_biofilm_biomass_crystal_violet` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `simulate_generalized_lotka_volterra_dynamics` | 用广义 Lotka-Volterra 模型模拟多物种微生物群落的动态。 |  | `` | 部分复刻 | 没有 gLV 相互作用矩阵的 ODE 求解与轨迹输出；可复刻（矩阵 ODE + RK4），纯 CPU。 |
| `predict_rna_secondary_structure` | 用 ViennaRNA 预测 RNA 序列的二级结构与最小自由能。 |  | `services/biomni-worker/offline_tools.py#predict_rna_secondary_structure` | 部分复刻 | 精确 fail-closed 条目：依赖缺失按上游错误语义失败，不返回占位。 |
| `simulate_microbial_population_dynamics` | 用 Gillespie 随机模拟算法模拟多物种微生物种群的随机动态。 |  | `` | 部分复刻 | 没有随机模拟（SSA）与多次重复轨迹统计；可复刻（Gillespie 直接法），纯 CPU。 |
| `isolate_purify_immune_cells` | 模拟从组织样本中酶解并用磁珠分选分离纯化免疫细胞的流程。 |  | `` | 部分复刻 | 没有湿实验流程编排与酶解/分选产量估算，被映射的 immunology-assay-v1 只做分组统计；规则化流程日志可复刻，不需外部 API。 |
| `estimate_cell_cycle_phase_durations` | 用 EdU/BrdU 双标流式数据与数学模型估计各细胞周期时相时长。 |  | `` | 部分复刻 | 没有细胞周期模型的最小二乘/ODE 拟合；可复刻（scipy least_squares），纯 CPU。 |
| `track_immune_cells_under_flow` | 在流动条件下逐帧追踪免疫细胞并按运动行为分类。 |  | `` | 部分复刻 | 没有目标检测、帧间关联跟踪与行为分类；可复刻（卡尔曼/匈牙利匹配），但需视频解码。 |
| `reconstruct_3d_face_from_mri` | 从头颈 MRI（NIfTI）分割面部组织并重建三维面部模型。 |  | `` | 部分复刻 | 没有 NIfTI 体数据读取、阈值分割与三维网格导出；可复刻但需 SimpleITK/VTK 类重依赖，主要受影像数据限制而非算力。 |
| `analyze_abr_waveform_p1_metrics` | 从听觉脑干反应（ABR）波形中提取 P1 波幅与潜伏期。 |  | `services/biomni-worker/offline_tools.py#analyze_abr_waveform_p1_metrics` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `analyze_ciliary_beat_frequency` | 对高速显微视频用 FFT 分析纤毛摆动频率。 |  | `` | 部分复刻 | 没有视频帧读取、ROI 选择与频谱估计；可复刻（FFT），但需视频解码。 |
| `analyze_protein_colocalization` | 对两个荧光通道做阈值化并计算蛋白共定位指标（Pearson/Manders）。 |  | `` | 部分复刻 | 没有图像读取、Otsu/Li/Yen 阈值与共定位系数计算；可复刻，但需图像解码。 |
| `calculate_brain_adc_map` | 用单指数扩散模型把 4D DWI 与 b 值表算成表观扩散系数（ADC）图。 |  | `` | 部分复刻 | 没有 NIfTI 4D 读取、逐体素指数拟合与 mask 裁剪；可复刻，需 nibabel + numpy。 |
| `analyze_endolysosomal_calcium_dynamics` | 用 ELGA/ELGA1 探针的发光时序分析内溶酶体钙动态（基线、峰值、衰减）。 |  | `` | 部分复刻 | 没有基线校正、给药时刻峰值与衰减速率拟合；可复刻，纯数值。 |
| `analyze_fatty_acid_composition_by_gc` | 由气相色谱的保留时间与峰面积推算组织脂肪酸组成。 |  | `services/biomni-worker/offline_tools.py#analyze_fatty_acid_composition_by_gc` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `analyze_hemodynamic_data` | 从原始血压波形计算收缩压、舒张压、平均动脉压、脉压等血流动力学参数。 |  | `` | 部分复刻 | 没有血压波形的搏动检测与参数计算；可复刻（峰值/谷值检测），纯 CPU。 |
| `simulate_thyroid_hormone_pharmacokinetics` | 用多室 ODE 药代模型模拟甲状腺激素在各组织间的转运与结合。 |  | `` | 部分复刻 | 没有多室 ODE 求解与时间曲线输出；可复刻（RK4/odeint），纯 CPU。 |

## cell-molecular

> Biomni cell-molecular 域共 23 个工具（cell_biology 5 个：细胞周期相位、运动聚类、FACS 分选、流式免疫表型、线粒体形态与膜电位；molecular_biology 18 个：ORF 注释、质粒注释、NCBI/Addgene 取序列、引物比对、PCR 模拟、酶切与酶位点、突变比对、sgRNA 设计、三类实验方案、引物设计、验证引物、Golden Gate 寡核苷酸与组装）。BioAgent 侧只有 molbio-clone-v1（酶切位点、ORF、引物 Tm、NGG sgRNA 四个固定输出）、crispr-edit-v1（短扩增子编辑距离分类）、flow-cyto-v1（导出事件表 k-means）、bioimaging-seg-v1（64x64 阈值原型）、database-query-v1（UniProt/GEO/ClinVar 白名单）与 protocols-lookup-v1（3 条离线卡片）与之相邻，无一为 full：8 个 partial（多为序列规则简化版）、3 个 fail-closed（FCS 阈值分选与 NCBI CDS/Addgene 取序列被显式拒绝）、12 个 missing（全部图像类工具、PCR/比对/质粒注释、Golden Gate 与实验方案生成）。规律是纯序列规则型缺口基本可在进程内复刻，而显微镜图像分析依赖 GPU 与图像模型、质粒注释依赖元件数据库、序列检索依赖外网 API 与数据湖，属不可本地复刻。

| Biomni 工具 | 用途 | BioAgent SKU | 代码位置 | 状态 | 差距 |
|---|---|---|---|---|---|
| `analyze_flow_cytometry_immunophenotyping` | 按表面标志门控策略解析 FCS 流式数据，定量各细胞群比例。 | flow-cyto-v1 | `src/lib/pipelines/real/runners/matrix.ts:288 (flowRunner / flow-cyto-v1)` | 部分复刻 | flow-cyto-v1 能对导出事件表分群并给各群通道中位数，但没有 FCS 解析、补偿矩阵与命名门控策略，属简化版；事件表层面可复刻。 |
| `annotate_open_reading_frames` | 用 Biopython 在正向与反向互补链上查找 DNA 序列的全部开放阅读框。 | molbio-clone-v1 | `src/lib/pipelines/real/runners/sequence.ts:117 (molbioRunner / molbio-clone-v1)` + `services/biomni-worker/offline_tools.py#annotate_open_reading_frames` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `digest_sequence` | 模拟限制酶消化 DNA 并返回各片段及其属性。 | molbio-clone-v1 | `src/lib/pipelines/real/runners/sequence.ts:117 (molbioRunner / molbio-clone-v1)` + `services/biomni-worker/offline_tools.py#digest_sequence` | 部分复刻 | A1 离线镜像是上游酶表的子集（34 酶 / 17 常用酶），非完整 REBASE 目录。 |
| `find_restriction_sites` | 在给定 DNA 序列中查找指定限制酶的识别位点。 | molbio-clone-v1 | `src/lib/pipelines/real/runners/sequence.ts:117 (molbioRunner / molbio-clone-v1)` + `services/biomni-worker/offline_tools.py#find_restriction_sites` | 部分复刻 | A1 离线镜像是上游酶表的子集（34 酶 / 17 常用酶），非完整 REBASE 目录。 |
| `find_restriction_enzymes` | 找出 DNA 序列中的常见限制酶位点及其切割位置。 | molbio-clone-v1 | `src/lib/pipelines/real/runners/sequence.ts:117 (molbioRunner / molbio-clone-v1)` + `services/biomni-worker/offline_tools.py#find_restriction_enzymes` | 部分复刻 | A1 离线镜像是上游酶表的子集（34 酶 / 17 常用酶），非完整 REBASE 目录。 |
| `find_sequence_mutations` | 以给定起点把 query 序列与 reference 序列比对并列出突变。 | crispr-edit-v1 | `src/lib/pipelines/real/runners/light-extra.ts:201 (crisprEditRunner / crispr-edit-v1)` + `services/biomni-worker/offline_tools.py#find_sequence_mutations` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `design_knockout_sgrna` | 检索预计算 sgRNA 库，为指定物种与基因设计敲除向导 RNA。 | molbio-clone-v1 | `src/lib/pipelines/real/runners/sequence.ts:117 (molbioRunner / molbio-clone-v1)` + `services/biomni-worker/offline_tools.py#design_knockout_sgrna` | 部分复刻 | 精确 fail-closed 条目：依赖缺失按上游错误语义失败，不返回占位。 |
| `design_primer` | 在给定序列窗口内按长度、GC 与 Tm 约束设计单条引物。 | molbio-clone-v1 | `src/lib/pipelines/real/runners/sequence.ts:117 (molbioRunner / molbio-clone-v1)` + `services/biomni-worker/offline_tools.py#design_primer` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `perform_facs_cell_sorting` | 按荧光参数阈值对 FCS 流式数据做 FACS 分选富集并导出分选细胞表。 | flow-cyto-v1 | `src/lib/pipelines/real/runners/matrix.ts:288 (flowRunner / flow-cyto-v1)` | 部分复刻 | flow-cyto-v1 明确拒绝解析 FCS 二进制、拒绝连接分选仪，只对导出事件表做 k-means，故按 FCS 阈值分选会直接失败；FCS 解析与阈值筛选可复刻（需 FlowIO 一类库）。 |
| `get_gene_coding_sequence` | 从 NCBI Entrez 取回指定基因在指定物种下的编码序列。 | database-query-v1 | `src/lib/pipelines/real/runners/database-query.ts (databaseQueryRunner / database-query-v1)` | 部分复刻 | database-query-v1 只白名单 UniProt/GEO/ClinVar 并明确拒绝其它 NCBI 库，取 CDS 会被拒；需外网 Entrez 权限，代码骨架可复刻。 |
| `get_plasmid_sequence` | 统一从 Addgene 或 NCBI 按编号或质粒名取回质粒序列。 | database-query-v1 | `src/lib/pipelines/real/runners/database-query.ts (databaseQueryRunner / database-query-v1)` | 部分复刻 | Addgene 与 NCBI 质粒接口都不在 database-query-v1 的主机白名单内，请求被明确拒绝；依赖外部 API（Addgene 还需授权），不可本地复刻。 |
| `quantify_cell_cycle_phases_from_microscopy` | 对 Calcofluor white 染色的显微图像统计各细胞周期相位细胞所占百分比。 |  | `` | 部分复刻 | 需显微图像分割加染色相位分类模型，BioAgent 只有 64x64 强度表阈值原型且明确拒绝 Cellpose/nnU-Net，属依赖 GPU 与图像模型，不可复刻。 |
| `quantify_and_cluster_cell_motility` | 从时序显微图像提取细胞运动特征并按运动模式聚类。 |  | `` | 部分复刻 | 没有细胞追踪与运动特征聚类实现；追踪与聚类逻辑本身可复刻，但图像栈读入与分割依赖外部图像模型。 |
| `analyze_mitochondrial_morphology_and_potential` | 从形态与膜电位两幅荧光显微图定量线粒体形态学与膜电位指标。 |  | `` | 部分复刻 | 无线粒体形态与膜电位图像分析；需双通道荧光分割与形态学度量，依赖外部图像模型，仅统计部分可复刻。 |
| `annotate_plasmid` | 调用 pLannotate 命令行注释质粒序列上的功能元件。 |  | `services/biomni-worker/offline_tools.py#annotate_plasmid` | 部分复刻 | 精确 fail-closed 条目：依赖缺失按上游错误语义失败，不返回占位。 |
| `align_sequences` | 把单条或多条短引物序列比对到长序列，允许一个错配并同时检查反向互补链。 |  | `services/biomni-worker/offline_tools.py#align_sequences` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `pcr_simple` | 用给定引物与模板序列模拟 PCR 扩增。 |  | `services/biomni-worker/offline_tools.py#pcr_simple` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `get_oligo_annealing_protocol` | 返回不磷酸化条件下的寡核苷酸退火标准实验方案。 |  | `services/biomni-worker/offline_tools.py#get_oligo_annealing_protocol` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `get_golden_gate_assembly_protocol` | 按插入片段数、片段长度与载体用量定制 Golden Gate 组装方案。 |  | `services/biomni-worker/offline_tools.py#get_golden_gate_assembly_protocol` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `get_bacterial_transformation_protocol` | 按抗性标记与序列重复性返回细菌转化标准方案。 |  | `services/biomni-worker/offline_tools.py#get_bacterial_transformation_protocol` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `design_verification_primers` | 为目标区域设计 Sanger 测序引物，先用已有引物池覆盖再补设计。 |  | `services/biomni-worker/offline_tools.py#design_verification_primers` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `design_golden_gate_oligos` | 基于骨架的 Type IIS 酶切位点分析设计带互补突出端的寡核苷酸。 |  | `services/biomni-worker/offline_tools.py#design_golden_gate_oligos` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `golden_gate_assembly` | 模拟 Golden Gate 组装，由骨架与片段预测最终构建体序列。 |  | `services/biomni-worker/offline_tools.py#golden_gate_assembly` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |

## lab-synth-glyco

> Biomni lab-synth-glyco 四域（lab_automation 3、synthetic_biology 8、bioengineering 7、glycoengineering 3）共 21 个工具。BioAgent 侧只有 5 条真实且相关的实现：glycoengineering-v1（N-X-S/T sequon + O-连接 S/T 密度启发式）、bacterial-genome-v1（OD600 倍增时间/菌落 Welch）、synbio-circuit-v1（短 DNA 的 GC 与密码子计数）、bioengineering-v1（仅复用 crispr-edit 的短扩增子编辑结局）、lab-liquid-handler-v1（Python ast 语法检查，不执行），另加 crispr-edit-v1。逐工具对照结果：full 0 个、partial 5 个、fail-closed 11 个、missing 5 个。11 个 fail-closed 全部来自 runner 的模式白名单/输入类型显式拒绝（钙成像、迁移、释药、肌纤维、神经轨迹、全细胞 ODE、SBML/回路仿真、密码子优化、条形码测序、FASTA 基因组），不是静默缺失。这些工具几乎都是纯序列或纯数值计算，本地即可复刻；真正的外部依赖只集中在 FAS 多结构域注释（Pfam/InterPro 数据或 API）、宿主密码子使用表、O-糖基化 SOTA 模型（NetOGlyc 4.0）与全细胞模型的刚性积分器（LSODA/BDF）。

| Biomni 工具 | 用途 | BioAgent SKU | 代码位置 | 状态 | 差距 |
|---|---|---|---|---|---|
| `test_pylabrobot_script` | 在 PyLabRobot 模拟后端中试运行给定脚本并返回执行测试报告。 | lab-liquid-handler-v1 | `src/lib/pipelines/real/runners/batch-j.ts (liquidHandlerRunner, L208-270)` | 部分复刻 | 只做 Python ast 语法检查与调用点列举，明确不 exec、不连硬件，没有 PyLabRobot 模拟后端、enable_tracking / timeout_seconds / save_test_report 参数；执行语义可复刻，但需 vendored pylabrobot 包（依赖 Python 运行时，非外部 API）。 |
| `analyze_bacterial_growth_rate` | 从 OD600 时间序列提取细菌生长参数（比生长速率、倍增时间、lag 期等）并出图。 | bacterial-genome-v1 | `src/lib/pipelines/real/runners/longtail.ts (bacterialRunner, L171-214)` | 部分复刻 | 只对 log2(OD) 做线性回归并把斜率倒数当倍增时间，缺 lag 期、最大 OD、比生长速率、R² 与生长曲线图（Biomni 会给参数表加图）；纯本地统计可复刻。 |
| `perform_crispr_cas9_genome_editing` | 模拟 CRISPR-Cas9 基因组编辑全流程，含向导 RNA 设计、递送与编辑结局分析。 | crispr-edit-v1 / bioengineering-v1 | `src/lib/pipelines/real/runners/light-extra.ts (crisprEditRunner, L200-208; runCrisprEditAnalysis L150-198) + runners/batch-j.ts (bioengineeringRunner, L157-177)` + `services/biomni-worker/offline_tools.py#perform_crispr_cas9_genome_editing` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `find_n_glycosylation_motifs` | 扫描蛋白序列中的 N-X-S/T（X≠P）N-糖基化 sequon，返回位置与模体。 | glycoengineering-v1 | `src/lib/pipelines/real/runners/sequence.ts (glycoRunner, L78-115)` + `services/biomni-worker/offline_tools.py#find_n_glycosylation_motifs` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `predict_o_glycosylation_hotspots` | 用局部 S/T 密度启发式预测 O-糖基化热点位点。 | glycoengineering-v1 | `src/lib/pipelines/real/runners/sequence.ts (glycoRunner, L97-103, L110)` + `services/biomni-worker/offline_tools.py#predict_o_glycosylation_hotspots` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `engineer_bacterial_genome_for_therapeutic_delivery` | 把启动子、基因、终止子与货物等元件整合进细菌基因组 FASTA，产出治疗性递送菌株设计方案。 | bacterial-genome-v1 | `src/lib/pipelines/real/runners/longtail.ts (bacterialRunner, L165-239)` | 部分复刻 | bacterial-genome-v1 只接受 growth.tsv / colonies.tsv，并对任何 FASTA/FASTQ/GenBank 输入显式拒绝（refuseSequencing），完全没有整合位点选择或构件串联逻辑；序列级整合设计可复刻，但选位点需离线基因组注释数据。 |
| `analyze_barcode_sequencing_data` | 从 FASTQ/FASTA 测序数据按侧翼序列或正则提取条形码，统计丰度并推断谱系关系。 | synbio-circuit-v1 | `src/lib/pipelines/real/runners/batch-j.ts (synbioCircuitRunner, L85-92)` | 部分复刻 | synbio-circuit-v1 的模式检查（/barcode/）与扩展名检查明确拒绝条形码测序及 FASTQ/FASTA；条形码提取与计数是纯本地字符串处理，可复刻，谱系树重建需另写算法。 |
| `analyze_bifurcation_diagram` | 对随参数变化的时间序列做分岔分析并生成分岔图。 | synbio-circuit-v1 | `src/lib/pipelines/real/runners/batch-j.ts (synbioCircuitRunner, L85-86)` | 部分复刻 | 模式串含 bifurc 时被显式拒绝（该 SKU 仅允许 GC/密码子计数）；峰值/周期检测加绘图可复刻，仓库已有 plots.ts 绘图基础，无需外部 API 或 GPU。 |
| `optimize_codons_for_heterologous_expression` | 按宿主密码子使用频率改写目标基因序列，以提高异源宿主中的表达。 | synbio-circuit-v1 | `src/lib/pipelines/real/runners/batch-j.ts (synbioCircuitRunner, L85-86, L105)` + `services/biomni-worker/offline_tools.py#optimize_codons_for_heterologous_expression` | 部分复刻 | A1 离线镜像是上游酶表的子集（34 酶 / 17 常用酶），非完整 REBASE 目录。 |
| `simulate_gene_circuit_with_growth_feedback` | 用 Hill 型动力学加生长反馈的 ODE 系统仿真基因调控回路动态。 | synbio-circuit-v1 | `src/lib/pipelines/real/runners/batch-j.ts (synbioCircuitRunner, L85-90)` | 部分复刻 | 模式串含 simul/sbml/circuit 即被拒绝，且不接受 .sbml/.xml 输入；自实现 RK4 即可复刻 Hill+生长反馈积分，无需外部 API/GPU。 |
| `analyze_cell_migration_metrics` | 从延时显微图像追踪细胞并计算迁移速度、方向性、位移等指标。 | bioengineering-v1 | `src/lib/pipelines/real/runners/batch-j.ts (bioengineeringRunner, L155-177)` | 部分复刻 | bioengineering-v1 的模式白名单只允许短扩增子编辑结局，错误信息显式点名拒绝迁移；跟踪算法可复刻，但依赖多帧 TIFF 读取与影像栈（skimage/trackpy），不依赖 GPU 或外部 API。 |
| `analyze_calcium_imaging_data` | 从钙成像荧光 TIFF 栈量化细胞数、事件率、衰减时间与信噪比。 | bioengineering-v1 | `src/lib/pipelines/real/runners/batch-j.ts (bioengineeringRunner, L164-168)` | 部分复刻 | 模式白名单显式拒绝钙成像；需 TIFF 栈解析与峰值/衰减拟合，算法可复刻，主要缺 Python 影像栈（非外部 API/GPU）。 |
| `analyze_in_vitro_drug_release_kinetics` | 对体外药物释放的浓度-时间数据拟合释放动力学模型。 | bioengineering-v1 | `src/lib/pipelines/real/runners/batch-j.ts (bioengineeringRunner, L164-168)` | 部分复刻 | 错误信息显式点名拒绝释药；零级/一级/Higuchi/Korsmeyer-Peppas 拟合是纯数值计算，可复刻，形态与 enzyme-kinetics-v1 的曲线拟合同构（属域归类问题而非能力缺口）。 |
| `analyze_myofiber_morphology` | 在组织切片多通道显微图像中定量肌纤维横截面积等形态学指标。 | bioengineering-v1 | `src/lib/pipelines/real/runners/batch-j.ts (bioengineeringRunner, L164-168)` | 部分复刻 | 肌纤维被显式拒绝；需多通道图像读取与 Otsu/自适应阈值分割，可复刻但依赖 skimage 影像栈（不依赖外部 API）。 |
| `decode_behavior_from_neural_trajectories` | 对神经活动做 PCA 降维，并解码对应行为变量。 | bioengineering-v1 | `src/lib/pipelines/real/runners/batch-j.ts (bioengineeringRunner, L164-168)` | 部分复刻 | 神经轨迹被显式拒绝；PCA 加线性/岭回归解码是纯数值计算，可复刻（Biomni 侧也只是 sklearn 基线）。 |
| `simulate_whole_cell_ode_model` | 以 ODE 系统仿真全细胞模型，支持 LSODA/RK45/BDF 等积分方法。 | bioengineering-v1 | `src/lib/pipelines/real/runners/batch-j.ts (bioengineeringRunner, L164-168)` | 部分复刻 | 全细胞 ODE 被显式拒绝；固定步长 RK4 可复刻，但 LSODA/BDF 等刚性求解器需 scipy 或外部数值库，自定义 ode_function 回调在 TS 侧也无法直接透传。 |
| `get_pylabrobot_documentation_liquid` | 返回 PyLabRobot 教程中液体处理（liquid handling）章节的文档文本。 |  | `services/biomni-worker/offline_tools.py#get_pylabrobot_documentation_liquid` | 部分复刻 | A1 离线镜像是上游酶表的子集（34 酶 / 17 常用酶），非完整 REBASE 目录。 |
| `get_pylabrobot_documentation_material` | 返回 PyLabRobot 教程中物料处理（material handling）章节的文档文本。 |  | `services/biomni-worker/offline_tools.py#get_pylabrobot_documentation_material` | 部分复刻 | 2026-12-06 归位：离线镜像是返回空串的真实现（GitHub zip 取不到时上游同样返回空串），从不抛异常，因此不是 fail-closed 条目；与兄弟 `get_pylabrobot_documentation_liquid` 同口径。 |
| `create_biochemical_network_sbml_model` | 按反应网络与动力学参数组装并写出 SBML 格式的生化网络模型文件。 |  | `services/biomni-worker/offline_tools.py#create_biochemical_network_sbml_model` | 部分复刻 | 精确 fail-closed 条目：依赖缺失按上游错误语义失败，不返回占位。 |
| `identify_fas_functional_domains` | 识别脂肪酸合酶（FAS）序列中的功能域并预测各域角色。 |  | `` | 部分复刻 | BioAgent 无多结构域注释工具（molbio-clone-v1 只扫限制酶位点、ORF、引物 Tm 与 NGG sgRNA），也没有对应拒绝路径；启发式域扫描可复刻，准确的域边界依赖 Pfam/InterPro 数据或 API。 |
| `list_glycoengineering_resources` | 返回糖基化工程相关外部工具与资源的精选清单（链接与备注）。 |  | `services/biomni-worker/offline_tools.py#list_glycoengineering_resources` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |

## genomics

> Biomni genomics 域共 19 个工具，围绕 scRNA 注释/批次/嵌入（11 个）、富集与区域/表观分析（4 个）、Hi-C/ChIP/motif（3 个）、跨物种与外部库（2 个）。BioAgent 侧无 full 覆盖：7 个 partial（sc-annotation 的 marker 打分、sc-batch 的位置校正、enrichment 的 ORA/GSEA、hic 的表汇总、tf-motif 的 IUPAC 扫描、区间重叠）多为自写 TS 简化实现，且基因集/marker 表极小（GO BP 仅 12 条、marker 仅 3 类）；4 个 fail-closed（Azimuth、scVI、MACS2、STATE 均在 runner 中显式拒绝并声明不返回占位结果）；8 个 missing（UCE、IMA、ARCHS4、比较基因组/单倍型、popV 标签迁移、BioMart 同源转换、ESM、Transcriptformer）。可复刻的多为 CPU 端算法（Harmony 迭代校正、bedtools 多集合交集、PWM 富集、kNN 标签迁移），真正缺口集中在需要外部 API/数据湖（ARCHS4、IMA、BioMart）、GPU 与预训练权重（UCE、STATE、ESM、Transcriptformer、Azimuth）以及比对工具链（MACS2、多基因组单倍型）的工具。

| Biomni 工具 | 用途 | BioAgent SKU | 代码位置 | 状态 | 差距 |
|---|---|---|---|---|---|
| `annotate_celltype_scRNA` | 对 scRNA-seq 做 leiden 聚类后，用 LLM 结合差异基因与参考迁移标签注释细胞类型。 | sc-annotation-v1 | `src/lib/pipelines/real/runners/single-cell.ts` | 部分复刻 | 用 3 类共 15 个 marker 的离线均值打分替代 leiden+LLM，无迁移标签；marker 表可本地扩充复刻，LLM 语义依赖外部 API（sc-cellagent-v1 对 LLM 明确 fail-closed）。 |
| `create_harmony_embeddings_scRNA` | 用 Harmony 做批次整合并输出校正后的低维嵌入。 | sc-batch-v1 | `src/lib/pipelines/real/runners/single-cell.ts` | 部分复刻 | 以 ComBat 位置项近似 Harmony，无迭代聚类与嵌入输出；Harmony 迭代校正可纯 CPU 复刻（harmony-pytorch 或 numpy 实现）。 |
| `get_gene_set_enrichment_analysis_supported_database_list` | 返回基因集富集分析所支持的数据库清单。 | enrichment-v1 | `src/lib/pipelines/real/runners/enrichment.ts` | 部分复刻 | 只能列出仓库内 3 个离线精选库（GO BP 仅 12 条、KEGG-lite、Reactome-lite），无 Enrichr 全库清单；清单本身可复刻，全库需外部下载。 |
| `gene_set_enrichment_analysis` | 对基因列表做富集分析，支持背景基因集、top-k 与柱状图。 | enrichment-v1 | `src/lib/pipelines/real/runners/enrichment.ts` | 部分复刻 | 超几何 ORA + 预排序 GSEA + BH 校正 + dotplot 是真实实现，但库仅 12 条 GO 与数十条精选通路，且无 Enrichr pathway/transcription/ontology 分支；全库结果需 GO/KEGG/Reactome 官方库（外部下载，KEGG 有许可限制）。 |
| `analyze_chromatin_interactions` | 从 Hi-C 数据（.cool/.hic）识别增强子-启动子互作与 TAD。 | hic-v1 | `src/lib/pipelines/real/runners/genomics-g.ts` | 部分复刻 | 只汇总已导出的接触表/TAD 表（差异 bin、TAD 中位长度与 Jaccard），不读 .cool/.hic、无 loop calling；增强子-启动子仅由 enhancer-gene-v1（intervals.ts）按 100 kb 距离近似；复刻 .cool 解析可用 cooler（Python CPU）。 |
| `find_enriched_motifs_with_homer` | 用 HOMER 在给定基因组区间中从头发现富集 motif。 | tf-motif-v1 | `src/lib/pipelines/real/runners/light-extra.ts` | 部分复刻 | 只做 IUPAC 精确匹配扫描（≤500 条/200 kb、≤32 motif、motif ≤40 bp），无背景模型与 de novo 富集统计；PWM 富集可本地实现，HOMER 本体属外部二进制 + 基因组数据。 |
| `analyze_genomic_region_overlap` | 对两组或多组基因组区间做重叠/交集统计。 | chipseq-v1 | `src/lib/pipelines/real/runners/ngs.ts` | 部分复刻 | 只有 query peak 对 control 的两集合重叠与 best Jaccard，无任意多集合 bedtools multiinter/intersect 语义；自写 BED 扫描可复刻，bedtools 属外部二进制。 |
| `annotate_celltype_with_panhumanpy` | 用 Panhuman Azimuth 神经网络（panhumanpy）做跨组织层级细胞类型注释。 | sc-annotation-v1 | `src/lib/pipelines/real/runners/single-cell.ts` | 部分复刻 | runner 显式拒绝 Azimuth/panhumanpy（"Azimuth 不在本 SKU，请求即失败"）；复刻需下载 Azimuth 参考模型并用 PyTorch 推理（外部模型 + GPU）。 |
| `create_scvi_embeddings_scRNA` | 为 scRNA-seq 生成 scVI/scANVI 隐空间嵌入并写回 AnnData。 | sc-batch-v1 | `src/lib/pipelines/real/runners/single-cell.ts` | 部分复刻 | 明确声明 scVI 未安装，只做 log1p 后按批次减均值的位置校正，无 VAE 嵌入；复刻需 scvi-tools/PyTorch 与训练算力（GPU 可选）。 |
| `perform_chipseq_peak_calling_with_macs2` | 用 MACS2 对 ChIP-seq 读段做 peak calling。 | chipseq-v1 | `src/lib/pipelines/real/runners/ngs.ts` | 部分复刻 | 显式不调 MACS2，只接收上游已调用的 narrowPeak/BED 并做汇总；本地装 MACS2（C/Python 二进制，CPU 可跑）即可复刻。 |
| `generate_embeddings_with_state` | 用 STATE SE-600M 模型为单细胞数据生成细胞状态嵌入。 | sc-foundation-v1 | `src/lib/pipelines/real/runners/gpu-infer.ts` | 部分复刻 | 仓库不捆绑 STATE/scGPT 权重，仅转调外部 python 推理程序（pipelines/tianhe/gpu_infer.py），缺权重/GPU 即拒绝执行；复刻依赖 HF 模型下载 + GPU。 |
| `get_uce_embeddings_scRNA` | 用 UCE 基础模型生成单细胞嵌入并映射到细胞类型。 |  | `` | 部分复刻 | 无 UCE 实现（upstream-map 仅名义映射到 sc-batch-v1，该 runner 不含任何嵌入）；复刻依赖 UCE 权重 + GPU，属外部模型。 |
| `map_to_ima_interpret_scRNA` | 把细胞嵌入映射到 IMA（Integrated Mega-Atlas）参考图谱并解读细胞状态。 |  | `services/biomni-worker/offline_tools.py#map_to_ima_interpret_scRNA` | 部分复刻 | 精确 fail-closed 条目：依赖缺失按上游错误语义失败，不返回占位。 |
| `get_rna_seq_archs4` | 按基因名查询 ARCHS4，返回 TPM 最高的若干组织表达谱。 |  | `` | 部分复刻 | database-query-v1 白名单只有 UniProt/GEO/ClinVar，不含 ARCHS4；接入 ARCHS4 REST API 即可复刻，属外部 API + 归档 H5 数据。 |
| `analyze_comparative_genomics_and_haplotypes` | 把多个基因组比对到参考，识别变异、共享/特有区段并判定单倍型结构。 |  | `` | 部分复刻 | upstream-map 名义映射到 chipseq-v1 但无语义；wgs/wes 只汇总已呼叫 VCF 且显式拒绝 BWA/GATK/HaplotypeCaller；复刻需 MSA + 变异 + 单倍型分型工具链（外部二进制、参考基因组）。 |
| `unsupervised_celltype_transfer_between_scRNA_datasets` | 用 popV 把已注释参考 scRNA 的细胞类型标签迁移到未注释查询数据。 |  | `` | 部分复刻 | 无参考→查询标签迁移能力（sc-annotation 只做 marker 打分并拒绝 CellTypist/SingleR/Azimuth）；kNN 标签迁移可纯 CPU 复刻，popV/scANVI 路线依赖 scVI 训练与参考图谱。 |
| `interspecies_gene_conversion` | 用 Ensembl BioMart 同源映射把 ENSEMBL 基因 ID 在物种间转换。 |  | `` | 部分复刻 | 无 BioMart 客户端，database-query-v1 白名单不含 ensembl.org；接入 BioMart REST 即可复刻，依赖外部 API 与同源映射表。 |
| `generate_gene_embeddings_with_ESM_models` | 用 ESM 蛋白语言模型计算各 isoform 嵌入并取均值作为基因表示。 |  | `services/biomni-worker/offline_tools.py#generate_gene_embeddings_with_ESM_models` | 明确拒绝 | 精确 fail-closed 条目：依赖缺失按上游错误语义失败，不返回占位。 |
| `generate_transcriptformer_embeddings` | 下载 Transcriptformer 检查点并生成细胞或基因级嵌入。 |  | `` | 部分复刻 | 无 Transcriptformer 支持，sc-foundation 只识别 scGPT 权重；依赖 checkpoint 下载 + GPU，属外部模型。 |

## imaging-path

> Biomni imaging-path 域共 17 个工具（bioimaging 10 + pathology 7），BioAgent 侧只有两个 SKU 承接：bioimaging-seg-v1 仅对 ≤64×64 数值强度表做固定阈值原型，并在代码里显式拒绝 nnU-Net / 刚体 / 仿射 / 形变 / 批量配准与 NIfTI、DICOM 输入；pathology-image-v1 仅统计 ≤256×256 数值 mask 或 regions/measurements 表。因此 full=0、partial=0、fail-closed=9、missing=8：所有真实影像分割与配准路径整体 fail-closed，可视化、相似度指标与 6 个病理量化工具无实现。缺口集中在医学影像 IO（NIfTI/DICOM/TIFF/SVS）、GPU 权重（nnU-Net/Cellpose）和分割库；其中 calculate_similarity_metrics 与 analyze_atp_luminescence_assay 属纯数值，可在进程内复刻，其余依赖外部影像库、GPU 权重或影像数据湖。

| Biomni 工具 | 用途 | BioAgent SKU | 代码位置 | 状态 | 差距 |
|---|---|---|---|---|---|
| `split_modalities` | 把 4D NIfTI（BRATS 的 FLAIR/T1w/t1gd/T2w）拆成各模态单独文件，供 nnU-Net 使用。 | bioimaging-seg-v1 | `src/lib/pipelines/real/runners/batch-k.ts` + `services/biomni-worker/offline_tools.py#split_modalities` | 明确拒绝 | 精确 fail-closed 条目：依赖缺失按上游错误语义失败，不返回占位。 |
| `prepare_input_for_nnunet` | 自动识别 4D 还是已拆分模态，把数据整理成 nnU-Net 输入目录结构。 | bioimaging-seg-v1 | `src/lib/pipelines/real/runners/batch-k.ts` + `services/biomni-worker/offline_tools.py#prepare_input_for_nnunet` | 明确拒绝 | 精确 fail-closed 条目：依赖缺失按上游错误语义失败，不返回占位。 |
| `segment_with_nn_unet` | 调用 nnU-Net 做医学影像分割（如脑肿瘤），支持多折集成、TTA 与混合精度。 | bioimaging-seg-v1 | `src/lib/pipelines/real/runners/batch-k.ts` | 明确拒绝 | BLOCKED_IMAGING 明确拒绝 nnunet/segment，且 bioimagingFullSegRefusal 说明即使设置 BIOMNI_NNUNET_WEIGHTS 本进程也不加载权重；复刻依赖 GPU + 权重 + 影像数据湖，生产机（1.9 GB）内不可跑。 |
| `quick_rigid_registration` | 用 SimpleITK 做刚体配准（仅平移旋转），含预处理、相似度与可视化。 | bioimaging-seg-v1 | `src/lib/pipelines/real/runners/batch-k.ts` | 明确拒绝 | BLOCKED_IMAGING 明确写「配准未实现 / 刚体配准未实现」；复刻需 SimpleITK 或 ANTs 加影像 IO，可 CPU 跑但须限体积。 |
| `quick_affine_registration` | 用 SimpleITK 做仿射配准（平移、旋转、缩放、剪切）。 | bioimaging-seg-v1 | `src/lib/pipelines/real/runners/batch-k.ts` | 明确拒绝 | BLOCKED_IMAGING 明确拒绝 affine；复刻需 SimpleITK 仿射变换与影像 IO，纯 CPU，无外部 API。 |
| `quick_deformable_registration` | 用 SimpleITK 做 B 样条形变配准，处理局部非线性形变，可设控制点数量。 | bioimaging-seg-v1 | `src/lib/pipelines/real/runners/batch-k.ts` | 明确拒绝 | BLOCKED_IMAGING 明确拒绝 deformable；复刻需 B-spline 优化器与影像 IO，计算量大，宜放天河而非生产机进程内。 |
| `batch_register_images` | 把目录内多张影像批量配准到同一参考影像，可选 rigid/affine/deformable。 | bioimaging-seg-v1 | `src/lib/pipelines/real/runners/batch-k.ts` | 明确拒绝 | BLOCKED_IMAGING 的 registration 一项即整类拒绝；复刻在单张配准之上加目录循环，仍依赖 SimpleITK 与影像数据湖。 |
| `segment_and_quantify_cells_in_multiplexed_images` | 在多通道组织图上分割细胞核，并按各通道量化蛋白表达水平。 | pathology-image-v1 | `src/lib/pipelines/real/runners/batch-j.ts` | 部分复刻 | pathologyImageRunner 对含 segment 的 mode 直接抛错拒绝，bioimaging 侧也明确拒绝 Cellpose/StarDist；复刻依赖核分割模型（GPU 权重）与多通道 TIFF，属 GPU/权重与影像数据依赖。 |
| `analyze_bone_microct_morphometry` | 从 3D micro-CT 影像计算骨密度、骨体积以及骨小梁数目、厚度与间距。 | pathology-image-v1 | `src/lib/pipelines/real/runners/batch-j.ts` | 部分复刻 | runner 的 limitations 明写「不是 nnU-Net、microCT 形态计量」，并拒收 TIFF 栈与权重文件；复刻需三维阈值分割与形态计量（Otsu 加骨架分析），可 CPU，依赖影像栈数据。 |
| `create_segmentation_visualization` | 用 nilearn 把分割结果叠到原始 MRI 上，输出多解剖视角图。 | bioimaging-seg-v1 | `services/biomni-worker/offline_tools.py#create_segmentation_visualization` | 明确拒绝 | 精确 fail-closed 条目：依赖缺失按上游错误语义失败，不返回占位。 |
| `calculate_similarity_metrics` | 计算两幅影像的互信息、均方误差、相关系数与归一化互相关。 | bioimaging-seg-v1 | `services/biomni-worker/offline_tools.py#calculate_similarity_metrics` | 明确拒绝 | 精确 fail-closed 条目：依赖缺失按上游错误语义失败，不返回占位。 |
| `create_registration_visualization` | 为配准结果生成对比图、差值图、叠加图与指标图表。 | bioimaging-seg-v1 | `` | 明确拒绝 | 无配准产物也无配准可视化；可复刻（SVG 差值/叠加图），但前提是先有影像配准实现。 |
| `analyze_aortic_diameter_and_geometry` | 从心血管影像测量主动脉根与升主动脉直径，并计算迂曲度、扩张指数等几何参数。 | pathology-image-v1 | `` | 部分复刻 | pathologyImageRunner 以 IMAGE_FILE 正则拒收 png/jpg/dicom 等影像文件，只做 mask 像素计数；复刻需 DICOM 读取加中心线几何，可 CPU，属影像 IO 依赖。 |
| `analyze_atp_luminescence_assay` | 用标准曲线把发光读数换算成胞内 ATP 浓度，并按细胞数或蛋白量归一。 | pathology-image-v1 | `` | 部分复刻 | 无 SKU 承接数据文件加标准曲线的标定流程（immunology-assay-v1 的 4PL 只服务 ELISA 表）；可复刻，标准曲线拟合与归一化是纯数值，无外部依赖。 |
| `analyze_thrombus_histology` | 在 H&E 血栓切片中识别并定量新鲜、细胞溶解、内皮化、纤维增生等成分。 | pathology-image-v1 | `` | 部分复刻 | 不读取 H&E 影像（IMAGE_FILE 显式拒收 svs/tif/png），也没有色彩解混或成分比例替代；复刻依赖切片影像数据与分割权重，仅 CPU 阈值法只能做近似。 |
| `analyze_intracellular_calcium_with_rhod2` | 用 Rhod-2 荧光图（背景、对照、刺激样本三张）估算胞内钙浓度。 | pathology-image-v1 | `` | 部分复刻 | 不读荧光显微图，也无背景扣除与对照比值逻辑；若已导出色值表可进程内复刻（背景扣除加比值），读 TIFF 需影像 IO 依赖。 |
| `quantify_corneal_nerve_fibers` | 对免疫荧光角膜神经纤维做阈值分割，量化纤维体积或密度。 | pathology-image-v1 | `` | 部分复刻 | bioimaging-seg-v1 的阈值原型只吃 ≤64×64 数值表且不属病理 SKU，病理侧只数 mask；复刻可做（Otsu/自适应阈值加连通域），需 TIFF 读取。 |

## genetics-cancer

> Biomni genetics-cancer 域共 15 个工具（genetics 9 + cancer_biology 6），BioAgent 侧无一个 full 覆盖：8 个 partial、1 个 fail-closed、6 个 missing。partial 集中在能被自写 TS 简化替代的表级/序列级环节——CRISPR 编辑结局（编辑距离分类，guide 与修复模板参数未使用）、TF motif（IUPAC 精确匹配而非 PWM 打分）、PCR（只有引物 Tm，无扩增与凝胶图）、流式衰老/凋亡（k-means 替代 FCS 门控）、体细胞突变（天河 Mutect2 可呼叫但无 SnpEff 注释）、结构变异（只汇总 SV 表，无 LUMPY 与 COSMIC/ClinVar 注释）、肿瘤 CNV（只标 focal，无 CNVkit/纯度倍性/HRD）。1 个 fail-closed 是 NMF：cancer-cnv-v1 在 CNV_BLOCKED 中显式拒绝 nmf 并声明不返回占位结果。6 个 missing 是 liftover、贝叶斯精细定位（deep VI）、msprime 人口史模拟、GBLUP 基因组预测、蛋白系统发生、DDR 网络。需要说明：src/lib/pipelines/upstream-map.ts 把这批工具几乎全部标成 shipped 并映射到 gwas-v1/crispr-edit-v1/cancer-cnv-v1/tumor-mut-pack-v1，但对照 runners 实际实现，liftover、finemap、人口史模拟、基因组预测、系统发生、DDR 六项在被映射的 runner 里完全没有对应代码，属于声明覆盖率虚高，应以实际 runner 为准。缺口性质：可复刻的是 CPU 端纯算法（chain 坐标转换、PWM 扫描、in-silico PCR、focal/HRD 指标、NMF、通路打分）；真正的硬依赖是外部工具链与数据湖（clustalw/mafft/iqtree、LUMPY、CNVkit、SnpEff、JASPAR/HOCOMOCO、UCSC chain、COSMIC）以及 GPU 训练（deep VI 精细定位、GBLUP 的数值求解虽在 CPU 但工程量大）。

| Biomni 工具 | 用途 | BioAgent SKU | 代码位置 | 状态 | 差距 |
|---|---|---|---|---|---|
| `analyze_cas9_mutation_outcomes` | 按参考序列汇总 Cas9 编辑读段，统计突变类型与结局（可选细胞系标签分组）。 | crispr-edit-v1 | `src/lib/pipelines/real/runners/light-extra.ts` | 部分复刻 | runCrisprEditAnalysis 只用编辑距离把克隆分为未编辑/替换/indel，没有逐读段 indel 谱、移码判定与 cell_line_info 分组；可复刻（纯序列运算，500 bp/64 条上限内）。 |
| `analyze_crispr_genome_editing` | 比对编辑前后序列，结合 guide RNA 与可选 HDR 修复模板判定编辑结果。 | crispr-edit-v1 | `src/lib/pipelines/real/runners/light-extra.ts` | 部分复刻 | 与上一个工具共用同一实现，guide_rna 与 repair_template 两个参数完全未使用，也没有切点定位与 HDR 模板比对；可复刻（需补 guide 匹配与模板比对逻辑）。 |
| `identify_transcription_factor_binding_sites` | 按转录因子名称在给定序列中检索并结合打分阈值报告结合位点。 | tf-motif-v1 | `src/lib/pipelines/real/runners/light-extra.ts` | 部分复刻 | motifRunner 只对用户自带的 motifs.tsv 做 IUPAC 精确匹配（无 PWM 打分、无阈值），不支持按 TF 名查库；可复刻，需内置 JASPAR/HOCOMOCO motif 数据并改为 PWM 扫描。 |
| `perform_pcr_and_gel_electrophoresis` | 对目标转基因做 in-silico PCR 扩增，并用琼脂糖凝胶电泳图可视化产物。 | molbio-clone-v1 | `src/lib/pipelines/real/runners/sequence.ts` | 部分复刻 | molbioRunner 只做引物设计/Tm、酶切位点、ORF 与 sgRNA，没有扩增产物计算与凝胶条带图；可复刻（纯序列 + SVG 作图）。注意 upstream-map 把该工具声明映射到 crispr-edit-v1，与实际实现不符。 |
| `analyze_cell_senescence_and_apoptosis` | 解析流式 FCS 数据，定量 SA-β-Gal 衰老群与 Annexin V/7-AAD 凋亡群。 | flow-cyto-v1 | `src/lib/pipelines/real/runners/matrix.ts` | 部分复刻 | flowRunner 不解析 FCS、无补偿矩阵与象限门控，只对已导出事件表做 k-means；可复刻，需引入 FCS 解析与门控逻辑。upstream-map 声明映射 cancer-cnv-v1，实际最近实现是 flow-cyto-v1。 |
| `detect_and_annotate_somatic_mutations` | 用 GATK Mutect2 呼叫肿瘤/正常配对体细胞突变，FilterMutectCalls 过滤后由 SnpEff 注释。 | wes-v1 / wgs-v1 | `src/lib/pipelines/real/runners/variants.ts` | 部分复刻 | 天河侧肿瘤/正常可跑 Mutect2（见 catalog.ts 的 wes/wgs 说明），但缺 FilterMutectCalls 与 SnpEff 功能注释；进程内 runner 把 mutect2 放进 VARIANT_CALLER_BLOCKED 明确拒绝，只汇总已呼叫 VCF。注释可复刻，呼叫依赖天河 GATK 与参考基因组（缺失即 fail-closed）。 |
| `detect_and_characterize_structural_variations` | 用 LUMPY 从测序数据检测结构变异，并用 COSMIC/ClinVar 做癌症与临床注释。 | longread-v1 | `src/lib/pipelines/real/runners/batch-h.ts` | 部分复刻 | longreadRunner 只汇总已有 SV 表的类型与长度中位数，不做 LUMPY 检测，也没有 COSMIC/ClinVar 注释（database-query-v1 只按 UID 查 ClinVar）；检测依赖外部工具与数据湖，注释部分可复刻。 |
| `analyze_copy_number_purity_ploidy_and_focal_events` | CNVkit 分段 + 纯度/倍性近似 + 简化 HRD 指标 + 指定基因的 focal 扩增/缺失。 | cancer-cnv-v1 | `src/lib/pipelines/real/runners/intervals.ts` | 部分复刻 | cancerCnvRunner 只对已有 segments.tsv 按 \|log2\|≥0.3 标 focal，缺 CNVkit 分段、纯度/倍性与 HRD 评分（ASCAT/ABSOLUTE/FACETS/PureCN/GISTIC 一律拒绝）；分段依赖 CNVkit+BAM 流程，focal 与 HRD 指标可复刻。 |
| `perform_gene_expression_nmf_analysis` | 对表达矩阵做非负矩阵分解，提取 metagene 与样本权重用于肿瘤亚型识别。 | cancer-cnv-v1 | `src/lib/pipelines/real/runners/intervals.ts` | 部分复刻 | CNV_BLOCKED 把 nmf 列为拒绝项（method=nmf 直接作业失败），SKU 描述亦写「不做 NMF」；无 metagene/权重分解，但可复刻（CPU，sklearn NMF 或自写乘性迭代）。 |
| `liftover_coordinates` | 用 liftover chain 文件把基因组坐标在 hg19 与 hg38 之间互相转换，并输出中间步骤。 |  | `services/biomni-worker/offline_tools.py#liftover_coordinates` | 部分复刻 | 精确 fail-closed 条目：依赖缺失按上游错误语义失败，不返回占位。 |
| `bayesian_finemapping_with_deep_vi` | 用深度变分推断对 GWAS summary statistics 做贝叶斯精细定位，给出后验包含概率与可信集。 |  | `` | 部分复刻 | gwas-v1 的 limitations 明确写「不做精细定位」，只输出 lambda GC 与 p<5e-8 位点；复刻需 LD 矩阵 + 变分模型（训练依赖 GPU/权重），属重资产，短期难落地。 |
| `simulate_demographic_history` | 用 msprime 按人口历史与溯祖模型（Kingman/beta）模拟 DNA 序列并输出 VCF。 |  | `` | 部分复刻 | 无溯祖/人口史模拟，runner 目录与树中均无 msprime 痕迹；可复刻，需新建 conda 环境装 msprime（CPU 即可）。 |
| `fit_genomic_prediction_model` | 用基因型与表型数据拟合线性混合模型做基因组预测（可含显性效应）。 |  | `` | 部分复刻 | 无 GBLUP/混合模型实现，gwas-v1 明确拒绝基因型矩阵（VCF/PLINK/BGEN 直接报错）；可复刻但需基因型矩阵与数值线性代数求解，工程量大、CPU 可跑。 |
| `analyze_protein_phylogeny` | 对蛋白序列做多序列比对（ClustalW/muscle）、建树（IQTree/邻接法）并可视化进化关系。 |  | `` | 部分复刻 | 无 MSA 与建树实现；可复刻，但依赖 clustalw/mafft/iqtree 外部二进制（CPU、可离线安装），属工具链依赖而非算法难点。 |
| `analyze_ddr_network_in_cancer` | 结合表达谱与突变矩阵分析肿瘤 DNA 损伤应答（DDR）网络的改变与依赖关系。 |  | `` | 部分复刻 | 无 DDR 通路打分或网络分析（upstream-map 声明映射到 cancer-cnv-v1，但该 runner 只是 segment 表汇总）；可复刻（表达+突变矩阵做通路打分，CPU）。 |

## omics-support

> 该域 10 个 Biomni 工具在 BioAgent 没有 full 覆盖：systems_biology 仅通量平衡一项为 partial（进程内单纯形只解小型 SBML），二聚化网络、代谢扰动、信号网络、RAS 四项被 fba-metabolic-v1 显式 fail-closed，结构比对与 ChatNT 无实现；support_tools 只有 worker 级持久 REPL 算 partial，函数源码读取与 Synapse 下载完全缺失。缺口以纯 CPU 可复刻为主，ChatNT 与 Synapse 依赖外部模型权重 / API 与数据湖。

| Biomni 工具 | 用途 | BioAgent SKU | 代码位置 | 状态 | 差距 |
|---|---|---|---|---|---|
| `perform_flux_balance_analysis` | 读取 SBML/JSON 代谢模型做通量平衡分析（FBA），可加反应边界约束、指定目标反应并导出各反应通量。 | fba-metabolic-v1 | `src/lib/pipelines/real/runners/batch-j.ts` | 部分复刻 | 仅用进程内两阶段单纯形解 ≤12 反应、≤8 内部代谢物、24 物种的小 SBML，目标只能取 SBML 自带向量，不接受 genome-scale、JSON 模型和 objective_reaction 参数；纯 CPU 可复刻（扩 LP 求解器 + SBML FBC 解析），不依赖外部 API。 |
| `run_python_repl` | 在 notebook 环境中执行给定的 Python 命令并返回输出结果。 | biomni-v1 | `services/biomni-worker/a1_sandbox_session.py` | 部分复刻 | 有真实持久、无网络的 REPL（A1SandboxSession.execute 支持 python/bash/r、单次超时、cgroup 限额并返回文本输出），但未注册成 Biomni 式可调用工具，不经 SKU 契约与计费。可复刻：把 execute 暴露为工具并补审计与富输出。 |
| `model_protein_dimerization_network` | 依据单体初始浓度、二聚体亲和常数（Ka）与网络拓扑，求解二聚化网络中各二聚体的平衡浓度。 | fba-metabolic-v1 | `src/lib/pipelines/real/runners/batch-j.ts` | 部分复刻 | fbaRunner 对 mode 含 dimer 直接拒绝（明示“信号网络、扰动、基因敲除和 COBRApy 未接通”）；需解耦合非线性平衡方程组，纯 CPU 可复刻。 |
| `simulate_metabolic_network_perturbation` | 基于 COBRA 模型构建动力学代谢网络，模拟指定时刻对某代谢物施加扰动后的时间响应。 | fba-metabolic-v1 | `src/lib/pipelines/real/runners/batch-j.ts` | 部分复刻 | perturb/ode/simul 模式被 fbaRunner 显式拒绝，不做动力学仿真；需自写 ODE 积分器（RK4/隐式），纯 CPU 可复刻，不依赖 COBRApy。 |
| `simulate_protein_signaling_network` | 用归一化 Hill 函数的 ODE 逻辑建模，模拟蛋白信号网络的动力学。 | fba-metabolic-v1 | `src/lib/pipelines/real/runners/batch-j.ts` | 部分复刻 | signal/ode 模式被 fbaRunner 显式拒绝；Hill 逻辑 ODE 与小型积分器可复刻，纯 CPU，无外部依赖。 |
| `simulate_renin_angiotensin_system_dynamics` | 模拟肾素-血管紧张素系统（RAS）各组分随时间变化的浓度，含 AT1R/Mas 反馈项。 | fba-metabolic-v1 | `src/lib/pipelines/real/runners/batch-j.ts` | 部分复刻 | renin 模式被 fbaRunner 显式拒绝；六组分 RAS ODE 含反馈项可复刻，纯 CPU，无需外部数据。 |
| `compare_protein_structures` | 比较两个 PDB 结构，按链识别结构差异与构象变化并输出比对结果。 | structure-query-v1 | `` | 部分复刻 | 无 PDB 坐标解析与叠合/RMSD 实现；structure-query-v1 只按 PDB/AlphaFold id 取条目元数据（标题、实验方法、分辨率），不读结构文件。可复刻（PDB 解析 + Kabsch/TM-align），纯 CPU。 |
| `query_chatnt` | 用 ChatNT 模型回答有关 DNA 序列功能与属性的问题，需指定推理设备。 | database-query-v1 | `` | 部分复刻 | 无 ChatNT 模型与推理路径；database-query-v1 白名单只有 UniProt/GEO/ClinVar，DNA 序列问答会整单失败。依赖 GPU 与 ChatNT 权重（外部模型下载），本仓库不可复刻。 |
| `read_function_source_code` | 按完整模块路径读取任意函数的源代码。 | biomni-v1 | `services/biomni-worker/offline_tools.py#read_function_source_code` | 部分复刻 | A1 离线镜像与上游函数语义等价，配 upstream oracle 向量对照。 |
| `download_synapse_data` | 按 Synapse entity ID 下载文件/数据集/文件夹/项目，需 SYNAPSE_AUTH_TOKEN 认证。 | biomni-v1 | `services/biomni-worker/offline_tools.py#download_synapse_data` | 部分复刻 | 精确 fail-closed 条目：依赖缺失按上游错误语义失败，不返回占位。 |
