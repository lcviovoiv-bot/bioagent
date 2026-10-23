# S3 Release 桶枚举实测报告（第 36 轮）

> 时间：2026-10-20 20:40
> 目标：`https://biomni-release.s3.amazonaws.com`
> 性质：零额度、纯静态实测，第一梯队深挖方向

## 一、结论（一句话）

**Biomni 官方 release 桶「目录锁、文件裸奔」—— 桶级 List 被禁（AccessDenied），
但全部 76 个 data_lake 对象 + benchmark.zip 均为对象级公开可读（HTTP 200，零签名、零鉴权）。**

## 二、探测方法与结果

| 探测项 | 请求 | 结果 |
|--------|------|------|
| 桶级列表 | `GET /?list-type=2&max-keys=1000` | ❌ `403 AccessDenied`（禁止列桶） |
| 对象级 GET（data_lake） | `GET /data_lake/<file>` | ✅ **76/76 全部 `200 OK`** |
| benchmark 打包 | `GET /benchmark.zip` | ✅ `200 OK`，3.84 MB |

- 文件名清单来源：`env_desc.py` 的 `data_lake_dict`（76 个键），
  与 S3 对象名**一一对应、全部命中**，说明开源仓库的 data_lake 字典就是
  该桶的真实清单，未做任何隐藏。
- benchmark.zip 元数据：`Content-Type: application/zip`、`Content-Length: 3843848`、
  `Last-Modified: Sun, 13 Jul 2025 04:48:33 GMT`。

## 三、对象清单 + 大小抽样（已实测的部分大文件）

| 文件 | 大小 | 内容 |
|------|------|------|
| `BindingDB_All_202409.tsv` | **6.25 GB** | 蛋白-小分子结合亲和力（药物发现） |
| `DepMap_CRISPRGeneDependency.csv` | 422 MB | 癌细胞系 CRISPR 基因依赖概率 |
| `DepMap_CRISPRGeneEffect.csv` | 430 MB | 全基因组 CRISPR 基因效应 |
| `DepMap_OmicsExpressionProteinCodingGenesTPMLogp1.csv` | 521 MB | 癌细胞系 TPM 表达 |
| `affinity_capture-ms.parquet` | 5.6 MB | 亲和捕获质谱 PPI |
| `broad_repurposing_hub_molecule_with_smiles.parquet` | 1.1 MB | Broad 药物重定位库 SMILES |
| `enamine_cloud_library_smiles.pkl` | 15 KB | Enamine REAL 库 SMILES |
| `evebio_*`（8 张表） | 8–13 KB | EveBio 药理学筛选 |
| `genebass_*`（3 个 pkl） | — | GeneBass 变异 |
| `msigdb_human_*`（9 个 parquet） | — | MSigDB 基因集 |
| `mousemine_*`（6 个 parquet） | — | MouseMine 基因集 |
| `txgnn_*`（2 个 pkl） | — | TXGNN 药物重定位预测 |

> 其余文件因脚本超时未取全 content-length，但状态码均已确认 200。

## 四、意义与风险研判

1. **数据面完整复现可能**：任何人在无账号、无 token 的情况下，即可直接
   下载 Biomni 平台学术版 data_lake 的全部 76 个底层数据集（含 6.25 GB 的
   BindingDB 和数百 MB 的 DepMap），复刻平台数据飞轮。
2. **商业版差异坐实**：`env_desc_cm.py` 商业版砍掉的 35 个数据集，其对象仍
   在该桶中公开存在（如 `evebio_*`、`enamine_*`、`txgnn_*` 等商业敏感数据），
   说明"商业模式"仅靠**软件层过滤**实现，**数据本体并未做访问隔离**。
3. **无鉴权裸奔**：对象级无签名 URL 即可 GET，属典型的 S3 桶策略配置问题
   （应设为 private + presigned URL，或至少加 bucket policy 白名单）。
4. **Last-Modified 线索**：benchmark.zip 最后更新 2025-07-13，可据此反推
   官方 release 节奏。

## 五、归档位置

- 本报告：`05_源码与平台内容/01_开源Biomni源码/S3_release桶枚举实测_第36轮.md`
- 数据清单：`biomni/env_desc.py`（76 项 data_lake_dict，已随源码归档）

## 六、下一步（可选）

- 下载 `benchmark.zip`（3.84 MB，含 hle/patient_gene_detection 基准）反解出
  官方评测基准的真实题目与评分标准 —— 这是**零额度可推进**的新增价值点。
- 对商业敏感数据（evebio/enamine/txgnn）做"商业版是否真隔离"的进一步交叉验证。
