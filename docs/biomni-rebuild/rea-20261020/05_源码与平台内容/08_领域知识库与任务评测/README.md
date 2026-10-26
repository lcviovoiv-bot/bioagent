# 08_领域知识库与任务评测 —— 第一梯队深挖证据

> 第 29 轮（2026-10-20）纯静态逆向产出。对应报告：`01_报告/Biomni_领域知识库任务评测与推理循环_第29轮_20261020.md`

## 本目录内容

| 文件 | 说明 |
|---|---|
| `sgRNA_design_guide.md` | 平台 sgRNA 设计三段式 SOP（Option1 验证序列 → CRISPick → de novo） |
| `single_cell_annotation.md` | 单细胞注释最佳实践 SOP（三方法 + 四步流程 + 验证 checklist） |
| `resource/addgene_grna_sequences.csv` | 300+ 人工 curated 验证 sgRNA 序列（322 行，含 PubMed ID 溯源） |
| `resource/CRISPick_download_links.txt` | 238 个 Broad Institute CRISPick 设计下载链接 |

## 核心结论速查

1. **know_how = 领域专家知识库**：`KnowHowLoader` 加载 markdown SOP，解析 metadata（作者/版本/许可/**commercial_use**），`content_without_metadata` 剥离元数据省 token 注入 agent。
2. **commercial_use 字段**：呼应 B6，`a1.py` 的 `_filter_know_how_for_commercial_mode()` 运行时按此字段过滤知识文档（❌/Not Allowed/Non-Commercial 则移除）。
3. **task 层评测哲学**：HLE + Lab-Bench 都计算 `refrain_ratio`（拒绝率），量化 agent"知道何时说不知道"的校准能力。
4. **Test-Time Scaling**：`a1.py` 的 `configure(self_critic, test_time_scale_round)` 实现 o1/o3 风格推理时扩展——self_critic 节点让 LLM 严厉批判自己的答案，循环 N 轮后结束。
5. **BiomniEval1**：9 类任务，托管 `hf://datasets/biomni/Eval1`，整合外部基准（HLE/Lab-Bench）+ 自研任务（GWAS/CRISPR/罕见病/患者基因）。

## 未归档的源码（已在 01_开源Biomni源码 全量树内）

- `biomni/know_how/loader.py`（348 行）
- `biomni/task/{base_task,hle,lab_bench}.py`（279 行）
- `biomni/agent/a1.py`（3001 行，核心推理循环）
- `biomni/eval/biomni_eval1.py`（325 行）
- `biomni/biorxiv_scripts/extract_biorxiv_tasks.py`（400 行）
