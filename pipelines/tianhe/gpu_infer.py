"""Real GPU inference for protein-design-v1 and sc-foundation-v1.

The production Next.js process does not load CUDA. This module runs on a host
that can (BIOGENIUS_GPU_IN_PROCESS=1) or on a Tianhe GPU node via run_task.sh.

It only copies files the external program wrote. It does not invent sequences,
embeddings, or cell-type labels. Missing GPU, weights, or a program is a
non-zero exit and no success report.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

DESIGN_ID = "protein-design-v1"
FOUNDATION_ID = "sc-foundation-v1"

NOT_GPU = {"ft_test", "mt_test", "normal", "debug", "cpu", "bio", "hpc_test", "local", "none"}


class InferError(SystemExit):
    pass


def fail(message: str) -> None:
    text = message.strip()
    if "拒绝执行" not in text:
        text = f"{text} 拒绝执行，不返回占位结果。"
    raise InferError(text)


def load_gpu_json(data: Path) -> None:
    path = data / "code" / "gpu.json"
    if not path.is_file():
        return
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        fail(f"code/gpu.json 无法解析：{exc}。")
    if not isinstance(payload, dict):
        fail("code/gpu.json 不是对象。")
    for key, value in payload.items():
        if isinstance(key, str) and isinstance(value, str) and not os.environ.get(key, "").strip():
            os.environ[key] = value


def read_task(data: Path) -> dict:
    path = data / "code" / "task.json"
    if not path.is_file():
        return {}
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {}
    return payload if isinstance(payload, dict) else {}


def concrete_device() -> bool:
    devices = (os.environ.get("CUDA_VISIBLE_DEVICES") or os.environ.get("BIOGENIUS_GPU_DEVICES") or "").strip()
    return bool(devices) and not re.fullmatch(r"(none|cpu|void|-1)", devices, flags=re.IGNORECASE)


def assert_gpu_and_weights(pipeline: str) -> Path:
    if os.environ.get("BIOGENIUS_GPU_PRESENT") != "1":
        fail("需要 BIOGENIUS_GPU_PRESENT=1。生产机没有随仓库捆绑 GPU。")
    if not concrete_device():
        fail("需要 CUDA_VISIBLE_DEVICES（或 BIOGENIUS_GPU_DEVICES）为具体设备，不能是 cpu、none 或 -1。")
    key = "BIOGENIUS_PROTEIN_DESIGN_WEIGHTS" if pipeline == DESIGN_ID else "BIOGENIUS_SC_FOUNDATION_WEIGHTS"
    raw = (os.environ.get(key) or "").strip()
    if not raw:
        fail(f"未设置 {key}。权重未随仓库捆绑。")
    path = Path(raw)
    if not path.exists():
        fail(f"{key} 指向的路径不存在。")
    if path.is_file():
        if path.stat().st_size <= 0:
            fail(f"{key} 指向空文件。")
        return path
    if path.is_dir():
        entries = [name for name in os.listdir(path) if name and not name.startswith(".")]
        if not entries:
            fail(f"{key} 目录是空的。")
        return path
    fail(f"{key} 不是权重文件或目录。")
    return path


def timeout_sec() -> int:
    raw = (os.environ.get("BIOGENIUS_GPU_INFER_TIMEOUT_SEC") or "3600").strip()
    try:
        value = int(raw)
    except ValueError:
        value = 3600
    return max(1, min(value, 24 * 3600))


def run_cmd(cmd: list[str], cwd: Path) -> None:
    try:
        completed = subprocess.run(
            cmd,
            cwd=str(cwd),
            timeout=timeout_sec(),
            check=False,
            capture_output=True,
            text=True,
        )
    except subprocess.TimeoutExpired:
        fail(f"推理程序超时（{timeout_sec()} 秒）：{cmd[0]}。")
    if completed.returncode != 0:
        tail = (completed.stderr or completed.stdout or "").strip()[-800:]
        detail = f" 程序输出：{tail}" if tail else ""
        fail(f"推理程序退出码 {completed.returncode}。{detail}")


def env_file(key: str) -> Path | None:
    raw = (os.environ.get(key) or "").strip()
    if not raw:
        return None
    path = Path(raw)
    if not path.is_file():
        fail(f"{key} 指向的文件不存在。")
    return path


def beside(weights: Path, name: str) -> Path | None:
    if weights.is_dir():
        candidate = weights / name
        if candidate.is_file():
            return candidate
    return None


def find_pdb(data: Path) -> Path:
    folder = data / "in"
    if not folder.is_dir():
        fail("蛋白设计需要 in/ 里的 PDB。不生成设计序列。")
    pdbs = sorted(path for path in folder.iterdir() if path.is_file() and path.suffix.lower() == ".pdb")
    gz = [path for path in folder.iterdir() if path.is_file() and path.name.lower().endswith(".pdb.gz")]
    if gz and not pdbs:
        fail("不在本进程解压 pdb.gz。请提供未压缩的 PDB。")
    if not pdbs:
        fail("蛋白设计需要 PDB（.pdb）。不生成设计序列。")
    if pdbs[0].stat().st_size <= 0:
        fail("PDB 是空文件。不生成设计序列。")
    return pdbs[0]


def find_sc_input(data: Path) -> Path:
    folder = data / "in"
    if not folder.is_dir():
        fail("单细胞基础模型需要 h5ad 或计数表。不返回 Foundation-lite 标签。")
    files = [path for path in folder.iterdir() if path.is_file()]
    h5ad = sorted(path for path in files if path.suffix.lower() == ".h5ad")
    tables = sorted(
        path
        for path in files
        if path.name.lower() in {"counts.tsv", "matrix.tsv", "expression.tsv", "cells.tsv"}
        or path.suffix.lower() in {".tsv", ".csv"}
    )
    chosen = h5ad[0] if h5ad else (tables[0] if tables else None)
    if chosen is None or chosen.stat().st_size <= 0:
        fail("单细胞基础模型需要非空的 h5ad 或计数表。不返回 Foundation-lite 标签。")
    return chosen


def ligand_checkpoint(weights: Path) -> Path:
    if weights.is_file():
        return weights
    preferred = [path for path in sorted(weights.rglob("*.pt")) if "ligand" in path.name.lower()]
    any_pt = preferred or sorted(weights.rglob("*.pt"))
    if not any_pt:
        fail("权重目录里没有 LigandMPNN checkpoint（*.pt）。")
    return any_pt[0]


def batches() -> str:
    raw = (os.environ.get("BIOGENIUS_LIGANDMPNN_BATCHES") or "1").strip()
    try:
        value = int(raw)
    except ValueError:
        value = 1
    return str(max(1, min(value, 1000)))


def resolve_design_tool(data: Path, weights: Path) -> tuple[str, Path]:
    requested = (os.environ.get("BIOGENIUS_PROTEIN_DESIGN_TOOL") or str(read_task(data).get("method") or "")).strip().lower()
    requested = requested.replace("_", "").replace("-", "")
    known = {"ligandmpnn": "ligandmpnn", "bindcraft": "bindcraft", "proteinmpnn": "proteinmpnn"}
    if requested and requested not in known:
        fail(f"不认识的蛋白设计工具 {requested}。只接受 LigandMPNN、BindCraft 或 ProteinMPNN。不返回设计序列。")

    def locate(kind: str) -> Path | None:
        if kind == "ligandmpnn":
            return env_file("BIOGENIUS_LIGANDMPNN") or beside(weights, "run.py")
        if kind == "bindcraft":
            return env_file("BIOGENIUS_BINDCRAFT") or beside(weights, "bindcraft.py")
        return env_file("BIOGENIUS_PROTEIN_MPNN") or beside(weights, "protein_mpnn_run.py")

    if requested:
        path = locate(requested)
        if path is None:
            fail(f"请求了 {requested}，但没有可执行入口。不返回设计序列。")
        return requested, path
    for kind in ("ligandmpnn", "bindcraft", "proteinmpnn"):
        path = locate(kind)
        if path is not None:
            return kind, path
    fail(
        "没有 LigandMPNN（BIOGENIUS_LIGANDMPNN）、BindCraft（BIOGENIUS_BINDCRAFT）或 ProteinMPNN（BIOGENIUS_PROTEIN_MPNN）。不返回设计序列。"
    )
    return "", Path()


def python_cmd(script: Path, args: list[str]) -> list[str]:
    if script.suffix.lower() == ".py":
        return [sys.executable, str(script), *args]
    return [str(script), *args]


def fasta_records(text: str) -> int:
    count = 0
    header = False
    buf: list[str] = []

    def flush() -> None:
        nonlocal count, header, buf
        if header and "".join(buf).strip():
            count += 1
        header = False
        buf = []

    for line in text.splitlines():
        if line.startswith(">"):
            flush()
            header = True
        elif header:
            buf.append(line.strip())
    flush()
    return count


def collect_fasta(folder: Path) -> str:
    chunks: list[str] = []
    paths = sorted(folder.rglob("*.fa")) + sorted(folder.rglob("*.fasta"))
    for path in paths:
        text = path.read_text(encoding="utf-8", errors="replace")
        if ">" not in text:
            continue
        chunks.append(text if text.endswith("\n") else text + "\n")
    return "".join(chunks)


def score_table(fasta: str) -> str:
    lines = ["id\tlength\tscore"]
    header = ""
    buf: list[str] = []

    def flush() -> None:
        nonlocal header, buf
        if not header:
            return
        seq = "".join(buf).strip()
        if not seq:
            header = ""
            buf = []
            return
        name = header[1:].split(",")[0].strip() or "design"
        match = re.search(r"score=([0-9.eE+-]+)", header)
        score = match.group(1) if match else ""
        lines.append(f"{name}\t{len(seq)}\t{score}")
        header = ""
        buf = []

    for line in fasta.splitlines():
        if line.startswith(">"):
            flush()
            header = line
        else:
            buf.append(line.strip())
    flush()
    return "\n".join(lines) + "\n"


def tsv_has_data(path: Path) -> bool:
    if not path.is_file() or path.stat().st_size <= 0:
        return False
    rows = [line for line in path.read_text(encoding="utf-8", errors="replace").splitlines() if line.strip()]
    return len(rows) >= 2


def bindcraft_cmd(script: Path, pdb: Path) -> list[str]:
    settings = (os.environ.get("BIOGENIUS_BINDCRAFT_SETTINGS") or "").strip()
    filters = (os.environ.get("BIOGENIUS_BINDCRAFT_FILTERS") or "").strip()
    advanced = (os.environ.get("BIOGENIUS_BINDCRAFT_ADVANCED") or "").strip()
    if settings:
        missing = [
            name
            for name, value in (
                ("BIOGENIUS_BINDCRAFT_FILTERS", filters),
                ("BIOGENIUS_BINDCRAFT_ADVANCED", advanced),
            )
            if not value or not Path(value).is_file()
        ]
        if not Path(settings).is_file():
            missing.insert(0, "BIOGENIUS_BINDCRAFT_SETTINGS")
        if missing:
            fail(f"BindCraft 官方入口缺少 {', '.join(missing)}。不生成结合物序列。")
        return python_cmd(script, ["--settings", settings, "--filters", filters, "--advanced", advanced])
    if (os.environ.get("BIOGENIUS_BINDCRAFT_CLI") or "").strip() == "skill":
        chains = (os.environ.get("BIOGENIUS_BINDCRAFT_CHAINS") or "A").strip()
        lengths = (os.environ.get("BIOGENIUS_BINDCRAFT_LENGTHS") or "70-100").strip()
        designs = (os.environ.get("BIOGENIUS_BINDCRAFT_NUM_DESIGNS") or "1").strip()
        return python_cmd(
            script,
            [
                "--target",
                str(pdb),
                "--target_chains",
                chains,
                "--binder_lengths",
                lengths,
                "--num_designs",
                designs,
            ],
        )
    fail(
        "BindCraft 需要 BIOGENIUS_BINDCRAFT_SETTINGS、BIOGENIUS_BINDCRAFT_FILTERS 和 BIOGENIUS_BINDCRAFT_ADVANCED（官方 JSON），或 BIOGENIUS_BINDCRAFT_CLI=skill。不生成结合物序列。"
    )
    return []


def extra_bindcraft_dirs() -> list[Path]:
    settings = (os.environ.get("BIOGENIUS_BINDCRAFT_SETTINGS") or "").strip()
    if not settings or not Path(settings).is_file():
        return []
    try:
        payload = json.loads(Path(settings).read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return []
    found: list[Path] = []
    if isinstance(payload, dict):
        for key in ("design_path", "output_dir", "out_folder"):
            value = payload.get(key)
            if isinstance(value, str) and value.strip():
                found.append(Path(value))
    return found


def harvest_design(kind: str, tool_out: Path, publish: Path) -> dict:
    search_roots = [tool_out, *extra_bindcraft_dirs()]
    fasta = ""
    summary: Path | None = None
    pdbs: list[Path] = []
    for root in search_roots:
        if not root.exists():
            continue
        if not fasta:
            fasta = collect_fasta(root)
        if summary is None:
            for name in ("summary.csv", "final_design_stats.csv"):
                candidate = root / name
                if candidate.is_file() and candidate.stat().st_size > 0:
                    summary = candidate
                    break
            if summary is None:
                matches = sorted(root.rglob("summary.csv"))
                if matches:
                    summary = matches[0]
        pdbs.extend(path for path in root.rglob("*.pdb") if path.is_file() and path.stat().st_size > 0)
    n_seq = fasta_records(fasta) if fasta else 0
    if kind in {"ligandmpnn", "proteinmpnn"} and n_seq < 1:
        fail(f"{kind} 没有写出带序列的 FASTA。不返回设计序列。")
    if kind == "bindcraft" and n_seq < 1 and summary is None and not pdbs:
        fail("BindCraft 没有写出 FASTA、summary.csv 或 PDB。不返回设计序列。")
    outputs: list[str] = []
    if n_seq >= 1:
        (publish / "designs.fa").write_text(fasta, encoding="utf-8")
        (publish / "design_scores.tsv").write_text(score_table(fasta), encoding="utf-8")
        outputs.extend(["designs.fa", "design_scores.tsv"])
    if summary is not None and summary.stat().st_size > 0:
        shutil.copyfile(summary, publish / "bindcraft_summary.csv")
        outputs.append("bindcraft_summary.csv")
    if pdbs:
        struct = publish / "structures"
        struct.mkdir(parents=True, exist_ok=True)
        lines = ["path\tbytes"]
        for index, pdb in enumerate(sorted(pdbs)):
            dest = struct / f"{index:04d}_{pdb.name}"
            shutil.copyfile(pdb, dest)
            lines.append(f"structures/{dest.name}\t{dest.stat().st_size}")
        (publish / "structures.tsv").write_text("\n".join(lines) + "\n", encoding="utf-8")
        outputs.append("structures.tsv")
    return {"tool": kind, "nSequences": n_seq, "outputs": outputs}


def run_design(data: Path, weights: Path, tool_out: Path, publish: Path) -> dict:
    pdb = find_pdb(data)
    kind, script = resolve_design_tool(data, weights)
    tool_out.mkdir(parents=True, exist_ok=True)
    if kind == "ligandmpnn":
        checkpoint = ligand_checkpoint(weights)
        cmd = python_cmd(
            script,
            [
                "--model_type",
                "ligand_mpnn",
                "--checkpoint_ligand_mpnn",
                str(checkpoint),
                "--pdb_path",
                str(pdb),
                "--out_folder",
                str(tool_out),
                "--batch_size",
                "1",
                "--number_of_batches",
                batches(),
            ],
        )
    elif kind == "proteinmpnn":
        weight_dir = weights if weights.is_dir() else None
        if weight_dir is None:
            fail("ProteinMPNN 需要权重目录（BIOGENIUS_PROTEIN_DESIGN_WEIGHTS），不是单个文件。不返回设计序列。")
        cmd = python_cmd(
            script,
            [
                "--pdb_path",
                str(pdb),
                "--out_folder",
                str(tool_out),
                "--path_to_model_weights",
                str(weight_dir),
                "--num_seq_per_target",
                batches(),
                "--sampling_temp",
                "0.1",
                "--batch_size",
                "1",
            ],
        )
    else:
        cmd = bindcraft_cmd(script, pdb)
    run_cmd(cmd, tool_out)
    meta = harvest_design(kind, tool_out, publish)
    meta["toolPath"] = str(script)
    meta["weights"] = str(weights)
    meta["note"] = "序列和结构只来自该程序写出的文件。本进程没有编造氨基酸序列。"
    return meta


def sc_task(data: Path) -> str:
    raw = (
        os.environ.get("BIOGENIUS_SC_FOUNDATION_TASK")
        or str(read_task(data).get("task") or read_task(data).get("mode") or read_task(data).get("method") or "")
    ).strip().lower()
    if raw in {"", "embed", "embedding", "embeddings"}:
        return "embed"
    if raw in {"annotate", "annotation", "celltype", "cell_type", "cell-type"}:
        return "annotate"
    fail(f"不认识的单细胞任务 {raw}。只接受 embed 或 annotate。不返回 Foundation-lite 标签。")
    return "embed"


def resolve_sc_script(weights: Path) -> Path | None:
    script = env_file("BIOGENIUS_SC_FOUNDATION")
    if script is not None:
        return script
    for name in ("foundation_predict.py", "embed.py"):
        found = beside(weights, name)
        if found is not None:
            return found
    return None


def looks_like_scgpt(weights: Path) -> bool:
    return weights.is_dir() and (weights / "vocab.json").is_file() and any(weights.glob("*.pt"))


def write_embedding_tsv(matrix, names, dest: Path) -> int:
    rows = []
    array = matrix.tolist() if hasattr(matrix, "tolist") else matrix
    width = 0
    for index, row in enumerate(array):
        values = [str(item) for item in list(row)]
        width = max(width, len(values))
        label = str(names[index]) if index < len(names) else str(index)
        rows.append([label, *values])
    if not rows or width < 1:
        fail("scGPT embed_data 没有返回嵌入。不写占位向量。")
    header = ["cell", *[f"d{i}" for i in range(width)]]
    body = ["\t".join(header)]
    for row in rows:
        padded = row[1:] + [""] * (width - (len(row) - 1))
        body.append("\t".join([row[0], *padded]))
    dest.write_text("\n".join(body) + "\n", encoding="utf-8")
    return len(rows)


def run_scgpt_embed(weights: Path, source: Path, publish: Path) -> dict:
    if source.suffix.lower() != ".h5ad":
        fail("进程内 scGPT embed_data 需要 h5ad。计数表不会被换成 Foundation-lite 标签。")
    try:
        import torch
        from scgpt.tasks import embed_data
    except Exception as exc:
        fail(f"权重目录像 scGPT 模型，但无法 import scgpt/torch：{exc}。不写 Foundation-lite 标签。")
    if not torch.cuda.is_available():
        fail("scGPT embed_data 需要 CUDA。torch.cuda.is_available() 为假。不改用 CPU，也不写占位嵌入。")
    try:
        adata = embed_data(str(source), str(weights), device="cuda", return_new_adata=True)
    except Exception as exc:
        fail(f"scGPT embed_data 失败：{exc}。不写占位嵌入。")
    obsm = getattr(adata, "obsm", {})
    matrix = None
    for key in ("X_scGPT", "X_scgpt"):
        if key in obsm:
            matrix = obsm[key]
            break
    if matrix is None:
        fail("scGPT 没有返回 X_scGPT。不写占位嵌入。")
    names = list(getattr(adata, "obs_names", []))
    count = write_embedding_tsv(matrix, names, publish / "embeddings.tsv")
    return {
        "tool": "scgpt.embed_data",
        "toolPath": "scgpt.tasks.embed_data",
        "weights": str(weights),
        "nSequences": 0,
        "nEmbeddingRows": count,
        "nCellTypes": 0,
        "outputs": ["embeddings.tsv"],
        "note": "嵌入来自 scGPT embed_data 的 X_scGPT。没有细胞类型标签，也没有 Foundation-lite 标签。",
    }


def harvest_sc(tool_out: Path, publish: Path, task: str) -> dict:
    embeddings = tool_out / "embeddings.tsv"
    if not embeddings.is_file():
        alt = tool_out / "embedding.tsv"
        embeddings = alt if alt.is_file() else embeddings
    labels = tool_out / "cell_types.tsv"
    outputs: list[str] = []
    n_emb = 0
    n_labels = 0
    if task == "annotate":
        if not tsv_has_data(labels):
            fail("注释任务没有写出 cell_types.tsv。不返回 Foundation-lite 标签。")
        shutil.copyfile(labels, publish / "cell_types.tsv")
        outputs.append("cell_types.tsv")
        n_labels = max(0, len([line for line in labels.read_text(encoding="utf-8").splitlines() if line.strip()]) - 1)
        if tsv_has_data(embeddings):
            shutil.copyfile(embeddings, publish / "embeddings.tsv")
            outputs.append("embeddings.tsv")
            n_emb = max(0, len([line for line in embeddings.read_text(encoding="utf-8").splitlines() if line.strip()]) - 1)
    else:
        if not tsv_has_data(embeddings):
            fail("嵌入任务没有写出 embeddings.tsv。不返回 Foundation-lite 标签。")
        shutil.copyfile(embeddings, publish / "embeddings.tsv")
        outputs.append("embeddings.tsv")
        n_emb = max(0, len([line for line in embeddings.read_text(encoding="utf-8").splitlines() if line.strip()]) - 1)
    return {"nEmbeddingRows": n_emb, "nCellTypes": n_labels, "outputs": outputs}


def run_foundation(data: Path, weights: Path, tool_out: Path, publish: Path) -> dict:
    source = find_sc_input(data)
    task = sc_task(data)
    script = resolve_sc_script(weights)
    if script is not None:
        tool_out.mkdir(parents=True, exist_ok=True)
        cmd = python_cmd(
            script,
            ["--weights", str(weights), "--input", str(source), "--out", str(tool_out), "--task", task],
        )
        run_cmd(cmd, tool_out)
        harvested = harvest_sc(tool_out, publish, task)
        return {
            "tool": script.name,
            "toolPath": str(script),
            "weights": str(weights),
            "nSequences": 0,
            "note": "表只来自该程序写出的文件。本进程没有编造嵌入或细胞类型。",
            **harvested,
        }
    if task == "annotate":
        fail(
            "进程内只在 scGPT 模型目录上调用 embed_data。注释需要 BIOGENIUS_SC_FOUNDATION 写出 cell_types.tsv。不从嵌入聚类出占位标签。"
        )
    if looks_like_scgpt(weights):
        return run_scgpt_embed(weights, source, publish)
    fail(
        "没有 BIOGENIUS_SC_FOUNDATION（或权重目录里的 foundation_predict.py / embed.py），也不是带 vocab.json 和 checkpoint 的 scGPT 目录。不返回 Foundation-lite 标签。"
    )
    return {}


def write_report(out: Path, pipeline: str, meta: dict) -> None:
    title = "蛋白设计" if pipeline == DESIGN_ID else "单细胞基础模型"
    files = "\n".join(f"- `{name}`" for name in meta.get("outputs") or [])
    text = f"""# {title}

- pipeline: `{pipeline}`
- 工具: `{meta.get("tool")}`
- 程序: `{meta.get("toolPath")}`
- 权重: `{meta.get("weights")}`

## 结果摘要

{meta.get("note")}
序列条数 {meta.get("nSequences", 0)}。嵌入行数 {meta.get("nEmbeddingRows", 0)}。细胞类型行数 {meta.get("nCellTypes", 0)}。

## 方法

调用操作员提供的 LigandMPNN、BindCraft、ProteinMPNN 或 scGPT / foundation 入口。只收录该程序写出的文件。

## 局限

权重不在仓库里。生产机约 1.9 GB，默认不在本进程加载 CUDA。天河 CPU 分区 ft_test / mt_test 不会被当成 GPU 队列。Geneformer 与 scFoundation 的进程内 API 未接，需要 BIOGENIUS_SC_FOUNDATION 脚本写出 embeddings.tsv 或 cell_types.tsv。注释任务不会用 marker 均值冒充基础模型。

## 产物

{files}
"""
    (out / "REPORT.md").write_text(text, encoding="utf-8")


def publish_outputs(publish: Path, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    for path in publish.rglob("*"):
        if not path.is_file():
            continue
        dest = out / path.relative_to(publish)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, dest)


SUCCESS_NAMES = {
    "designs.fa",
    "design_scores.tsv",
    "bindcraft_summary.csv",
    "structures.tsv",
    "embeddings.tsv",
    "cell_types.tsv",
    "inference.json",
    "REPORT.md",
}


def cleanup_success(out: Path) -> None:
    if not out.exists():
        return
    for name in SUCCESS_NAMES:
        target = out / name
        if target.is_file():
            target.unlink()
    struct = out / "structures"
    if struct.is_dir():
        shutil.rmtree(struct, ignore_errors=True)


def run_pipeline(pipeline: str, data: Path, out: Path, write_report_file: bool = False) -> list[dict]:
    if pipeline not in {DESIGN_ID, FOUNDATION_ID}:
        fail(f"{pipeline} 不是 GPU 权重 SKU。")
    load_gpu_json(data)
    queue = (os.environ.get("BIOGENIUS_TIANHE_GPU_QUEUE") or "").strip()
    if queue in NOT_GPU:
        fail(f"BIOGENIUS_TIANHE_GPU_QUEUE={queue} 不是 GPU 分区。不会改投 ft_test。")
    weights = assert_gpu_and_weights(pipeline)
    work = data / "work"
    tool_out = work / "gpu-tool"
    publish = work / "gpu-publish"
    if tool_out.exists():
        shutil.rmtree(tool_out)
    if publish.exists():
        shutil.rmtree(publish)
    publish.mkdir(parents=True, exist_ok=True)
    try:
        if pipeline == DESIGN_ID:
            meta = run_design(data, weights, tool_out, publish)
        else:
            meta = run_foundation(data, weights, tool_out, publish)
        meta.setdefault("nEmbeddingRows", 0)
        meta.setdefault("nCellTypes", 0)
        meta.setdefault("nSequences", 0)
        meta["pipelineId"] = pipeline
        if "inference.json" not in meta["outputs"]:
            meta["outputs"].append("inference.json")
        (publish / "inference.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        if write_report_file:
            write_report(publish, pipeline, meta)
            if "REPORT.md" not in meta["outputs"]:
                meta["outputs"].append("REPORT.md")
            (publish / "inference.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        publish_outputs(publish, out)
    except InferError:
        cleanup_success(out)
        raise
    except Exception as exc:
        cleanup_success(out)
        fail(f"推理失败：{exc}。")
    kind_of = {
        "designs.fa": "text",
        "design_scores.tsv": "table",
        "bindcraft_summary.csv": "table",
        "structures.tsv": "table",
        "embeddings.tsv": "table",
        "cell_types.tsv": "table",
        "inference.json": "text",
        "REPORT.md": "text",
    }
    return [
        {"id": name.replace(".", "_"), "path": name, "kind": kind_of.get(name, "text")}
        for name in meta["outputs"]
        if (out / name).is_file()
    ]


def main(argv: list[str]) -> int:
    data = Path(os.environ.get("ZS_SCRATCH_DIR") or os.environ.get("DATA_DIR") or "")
    pipeline = os.environ.get("ZS_PIPELINE_ID", "")
    write_report_file = False
    args = argv[1:]
    index = 0
    while index < len(args):
        if args[index] == "--data-dir" and index + 1 < len(args):
            data = Path(args[index + 1])
            index += 2
            continue
        if args[index] == "--pipeline" and index + 1 < len(args):
            pipeline = args[index + 1]
            index += 2
            continue
        if args[index] == "--write-report":
            write_report_file = True
            index += 1
            continue
        fail(f"未知参数 {args[index]}。")
    if not str(data):
        fail("需要 --data-dir 或 ZS_SCRATCH_DIR。")
    out = data / "out"
    run_pipeline(pipeline, data, out, write_report_file=write_report_file)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main(sys.argv))
    except BrokenPipeError:
        raise SystemExit(0)
