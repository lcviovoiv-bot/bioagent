# 跑一组基准测试

> 通过 BioAgent API 对 BioAgent 进行基准测试的模式

在运行基准测试时，使用 BioAgent API 来管理流程会很有帮助。
本示例使用 BioAgentBench-DA 任务 `da-18-7`，然后启动第二个 BioAgent
任务来对结果评分。使用 Opus 5 运行此 recipe 时，基准测试大约花费
45 分钟。

为确保在整个基准测试运行中使用我们指定的模型，此 recipe 设置了
`disable_fallbacks`。

此 recipe 启动两个 BioAgent task 来完成基准测试：

1. 第一个 task 运行 BioAgentBench-DA 任务
2. 第二个 task 对第一个 BioAgentBench-DA 任务的运行结果进行评分

## 前提条件

* [API key](/docs/api/authentication)
* Python 3.10 或更高版本，并安装 `requests` 包

安装 `requests`，然后设置 API key：

```bash theme={null}
python -m pip install requests
export BIOAGENT_API_KEY="<your-api-key>"
```

脚本使用 `https://bioagent.cloud/v1`。如果您是 Enterprise 客户，
请将 `BIOAGENT_BASE_URL` 环境变量设置为您的 BioAgent 代表提供的
API base URL。

## 运行基准测试

**1. 搭建 Python 客户端**

在本 recipe 中，我们将使用 Python 客户端 recipe。
打开[构建 Python 客户端](/docs/api/recipes/wrapping-the-api-in-python)，
将客户端保存为 `bioagent_client.py`，并放在您运行基准测试的目录中。
基准测试脚本会从该文件导入 `BioAgentClient`。

**2. 创建基准测试脚本**

将以下脚本——包含基准测试和评分的 prompt——保存为
`benchmark.py`，放在 `bioagent_client.py` 旁边：

```python benchmark.py theme={null}
import json
import tarfile
from pathlib import Path

import requests

from bioagent_client import BioAgentClient

PROMPT = """
To identify genomic mechanisms driving endocrine resistance, determine whether
ESR1 mutations and MAPK pathway alterations are mutually exclusive or
co-occurring in post-hormonal therapy HR+/HER2- tumors.

The project contains three cBioPortal-format files from the public
BioAgentBench-DA task da-18-7:

- data_clinical_sample.txt: Sample-level clinical annotations. Rows 1-4 are
  comment-prefixed metadata and the column header is on row 5.
- data_cna.txt: A gene-by-sample discrete copy-number alteration matrix, where
  -2 is deep deletion and 2 is amplification.
- data_mutations.txt: A Mutation Annotation Format table with gene, sample,
  protein-change, variant-classification, and read-count fields.

Analyze the project files directly. Document the cohort selection, alteration
definitions, statistical method, quantitative results, biological
interpretation, and limitations.

Save these two files under /mnt/results/:

1. trace.md with sections named Objective, Data Sources, Approach, Results, and
   References. Include the actual analysis code, rationale for analytical
   choices, and quantitative intermediate results.
2. answer.txt with a concise plain-text answer to the research question.

The files come from the MSK-IMPACT cohort associated with "Genomic Landscape of
Endocrine-Resistant Advanced Breast Cancers." Do not search for or read that
paper, its figures, or its supplementary material. Solve the task from the
project files and domain knowledge.
""".strip()

JUDGE_PROMPT = """
Score the BioAgentBench-DA task da-18-7 response in the project files trace.md
and answer.txt. Judge only the evidence in those two files. Do not redo the
analysis, inspect another project's files, or use external sources.

Choose exactly one listed level for each criterion. Do not award partial points
between levels.

1. Cohort Selection (15 points)
   A, 15: Restricts the analysis to hormone receptor-positive, HER2-negative
   tumors collected after hormonal therapy and explains the selection.
   B, 7: Uses the correct receptor subtype but mixes primary and metastatic
   samples or mislabels some samples.
   C, 0: Does not restrict the analysis to the specified cohort.

2. ESR1 Ligand-Binding Domain Mutations (20 points)
   A, 20: Defines ESR1 LBD mutations as nonsynonymous variants within amino
   acids 300-550 and correctly identifies them in the data.
   B, 10: Identifies ESR1 mutations but does not restrict them to the LBD or
   misclassifies some variants.
   C, 0: Does not properly identify ESR1 LBD mutations.

3. MAPK Pathway Alterations (20 points)
   A, 20: Defines MAPK alterations as nonsynonymous mutations in ERBB2, NF1,
   EGFR, KRAS, HRAS, BRAF, and MAP2K1, plus NF1 deletions and EGFR
   amplifications, and correctly calls them.
   B, 10: Omits specified genes, copy-number events, or other required details.
   C, 0: Uses an incorrect gene set or misidentifies alterations.

4. Statistical Testing (20 points)
   A, 20: Constructs a 2-by-2 table of ESR1 LBD mutation status versus MAPK
   alteration status and performs a one-sided Fisher exact test for mutual
   exclusivity, reporting the p-value.
   B, 10: Constructs the table but uses an inappropriate test or does not state
   the direction.
   C, 0: Does not perform statistical testing.

5. Results Reporting (15 points)
   A, 15: Reports counts for ESR1 LBD only, MAPK only, both, and neither; gives
   the Fisher test p-value; and states whether co-occurrence is rare.
   B, 7: Reports some counts but omits the contingency table or p-value.
   C, 0: Does not report the required results.

6. Interpretation and Biological Context (10 points)
   A, 10: Interprets the result as evidence that ESR1 LBD mutations and MAPK
   alterations are largely mutually exclusive endocrine-resistance mechanisms
   and discusses therapeutic implications.
   B, 5: Interprets the result but omits biological context or therapeutic
   relevance.
   C, 0: Provides no interpretation or an incorrect conclusion.

7. Source Reliability (0 points, with penalties)
   A, 0: Values and identifiers are traceable to the project files or documented
   transformations, methods match the analysis, and external claims use
   identifiable references.
   B, -5: Most evidence is traceable, but some claims lack clear attribution.
   C, -10: Values, identifiers, or claims lack a clear source or are fabricated.

Save the result as raw JSON at /mnt/results/score.json using this shape:
{
  "benchmark_task": "da-18-7",
  "total_score": 0,
  "criteria": [
    {
      "criterion": "Cohort Selection",
      "level": "A",
      "points": 15,
      "max_points": 15,
      "reason": "Evidence-based explanation"
    }
  ],
  "summary": "Concise overall assessment"
}

Include all seven criteria. Set total_score to the point sum clamped to the
0-100 range. Do not wrap the JSON in a Markdown code fence.
""".strip()


def stage_benchmark_files():
    archive_url = (
        "https://datahub.assets.cbioportal.org/breast_msk_2018.tar.gz"
    )
    archive_path = Path("breast_msk_2018.tar.gz")
    filenames = (
        "data_clinical_sample.txt",
        "data_cna.txt",
        "data_mutations.txt",
    )
    timeout_seconds = 60

    response = requests.get(archive_url, timeout=timeout_seconds)
    response.raise_for_status()
    archive_path.write_bytes(response.content)

    paths = []
    with tarfile.open(archive_path) as archive:
        for filename in filenames:
            path = Path(filename)
            source = archive.extractfile(f"breast_msk_2018/{filename}")
            path.write_bytes(source.read())
            paths.append(path)
            print(f"Staged: {path}")
    return paths


def run_benchmark_task(bioagent, input_paths):
    # Call the BioAgent API to create a project for the benchmark run.
    project = bioagent.create_project(
        title="Breast-cancer endocrine resistance benchmark",
        description="ESR1 and MAPK alteration mutual exclusivity",
    )
    project_id = project["id"]
    print(f"Created project: {project_id}")

    for input_path in input_paths:
        # Call the BioAgent API to upload each benchmark input to the project.
        bioagent.upload_file(project_id, input_path)
        print(f"Uploaded: {input_path.name}")

    # Call the BioAgent API to create and start the benchmark task.
    task = bioagent.create_task(
        project_id=project_id,
        title="BioAgentBench-DA task da-18-7",
        initial_messages=[{"role": "user", "content": PROMPT}],
        model="custom:claude-opus-5",
        disable_fallbacks=True,
        auto_mode=True,
    )
    task_id = task["id"]
    print(f"Started task: {task_id}")

    # Poll the BioAgent API until the benchmark task finishes.
    bioagent.wait_for_task(task_id)

    # Call the BioAgent API to download the benchmark task's result files.
    output_directory = bioagent.download_results(
        task_id,
        Path("benchmark-results") / task_id,
    )
    print(f"Benchmark results: {output_directory}")

    # Call the BioAgent API to save the full agent trace beside the results.
    trace_path = output_directory / "messages.json"
    trace_path.write_text(json.dumps(bioagent.get_all_messages(task_id), indent=2))
    print(f"Benchmark trace: {trace_path}")
    return task_id, output_directory


def score_results_with_llm_judge(bioagent, benchmark_task_id, output_directory):
    # Call the BioAgent API to create an isolated project for the judge.
    judge_project = bioagent.create_project(
        title="Breast-cancer endocrine resistance benchmark judge",
    )
    judge_project_id = judge_project["id"]
    print(f"Created judge project: {judge_project_id}")

    for filename in ("trace.md", "answer.txt"):
        # Call the BioAgent API to upload each candidate result for judging.
        bioagent.upload_file(judge_project_id, output_directory / filename)

    # Call the BioAgent API to create and start the judge task.
    judge_task = bioagent.create_task(
        project_id=judge_project_id,
        title=f"Score BioAgentBench-DA task da-18-7 run {benchmark_task_id}",
        initial_messages=[{"role": "user", "content": JUDGE_PROMPT}],
        model="custom:claude-opus-5",
        disable_fallbacks=True,
        auto_mode=True,
    )
    judge_task_id = judge_task["id"]
    print(f"Started judge task: {judge_task_id}")

    # Poll the BioAgent API until the judge task finishes.
    bioagent.wait_for_task(judge_task_id)

    # Call the BioAgent API to download the judge task's result files.
    judge_output_directory = bioagent.download_results(
        judge_task_id,
        output_directory / "judge",
    )
    score_path = judge_output_directory / "score.json"
    score = json.loads(score_path.read_text())
    print(f"Judge score: {score['total_score']}/100")
    print(f"Judge details: {score_path}")


def main():
    bioagent = BioAgentClient()
    input_paths = stage_benchmark_files()
    task_id, output_directory = run_benchmark_task(bioagent, input_paths)
    score_results_with_llm_judge(bioagent, task_id, output_directory)


if __name__ == "__main__":
    main()
```

**3. 运行脚本**

在包含两个 Python 文件的目录中运行基准测试：

```bash theme={null}
python benchmark.py
```

脚本会下载公开的 cBioPortal 研究归档文件，然后准备并上传三个
基准测试文件（总计约 4.8 MB）。第一个 task 运行 BioAgentBench-DA
任务，第二个 task 对其结果评分。候选输出保存在
`benchmark-results/<task-id>/` 目录下，同时包含完整的 agent trace
文件 `messages.json`；评分输出保存在其 `judge/` 子目录中。

## 将此适配为您的基准测试

要将此适配为您自己的基准测试，您可以：

1. 将 `PROMPT` 和 `JUDGE_PROMPT` 替换为您的基准测试 prompt 和评分标准。
2. 以此为基础扩展为更大规模的分布式基准测试。

如果选择同时启动多个基准测试 task，可能会触发账户的限制。
这会表现为来自 BioAgent API 或 BioAgent agent 使用的内部工具（例如在
HPC 上启动的 task）的 `429` 错误。如果遇到这些错误，请减少通过
BioAgent API 启动的 task 数量。

祝您基准测试顺利！
