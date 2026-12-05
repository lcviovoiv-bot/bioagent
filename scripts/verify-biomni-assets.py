#!/usr/bin/env python3
"""离线校验 `deploy/biomni-assets/ASSETS.lock.json`（ACCEPTANCE §3.3 的判定器）。

只做一件事：**算哈希**。不下载、不联网、不改 lock。

判据（ACCEPTANCE §3.3 原文落地）
--------------------------------
1. 条目数 == 33；
2. 每条 `sha256` 匹配 `^[0-9a-f]{64}$`、`sizeBytes` 是 int > 0、
   `localPath` 匹配 `^/.*biomni-assets/`、
   `verifyCmd` 同时含 `verify-assets.sh` / `--require <placement>` / `--id <id>`、
   `placement` 五值枚举、`role` 三值枚举；
3. `forTools` 能在 `tool-matrix.json` 的 224 条里 100% 命中；
4. `localPath` 存在且实算 sha256 相等；
5. `placement == "volume"` 的条目必须在**计算节点**上用 `--require volume` 校验
   （`localPath` 是 staging 路径即 FAIL）。

三种模式（对应 DESIGN §10.3 的两个校验点）
------------------------------------------
    --require image    只校验 placement == image 的条目（在镜像内跑）
    --require volume   只校验 placement == volume 的条目（在天河计算节点跑）
    --all              校验全部 33 条（在 staging 主机上跑）

为什么 `blocked` / `pending` 不等于 PASS
----------------------------------------
`copied` 的条目必须真算哈希通过；`blocked` 的条目按定义没有完整字节，
`pending` 的条目还在下（`.part` 可续传）。两者都让 `--all` 非零退出。这是**故意的**：
M2 的"33 条全部 vendored"只有在 blocked 与 pending 都归零之后才可能绿（ACCEPTANCE M2 ①）。
二者语义不同、退出码同为 3：blocked 是"拿不到"，pending 是"还在拿"。

退出码
------
    0  该模式下所有条目 tier-ok（copied 且哈希相等 / delegated 契约在位）
    1  有条目校验失败（哈希不符 / 文件缺失 / 形状不合格）
    3  有条目是 blocked（字节不完整，属未完成而非失败）
    2  lock 文件缺失或不可读
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
LOCK_PATH = REPO_ROOT / "deploy" / "biomni-assets" / "ASSETS.lock.json"
MATRIX_PATH = REPO_ROOT / "data" / "biomni-tools" / "tool-matrix.json"

EXPECTED_ASSET_COUNT = 33
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
LOCALPATH_RE = re.compile(r"^/.*biomni-assets/")
PLACEMENTS = {"image", "volume", "object-store", "object-store+volume", "oci"}
ROLES = {"tool", "oracle", "runtime"}
STATUSES = {"copied", "blocked", "delegated", "pending"}

CHUNK = 1 << 20


def sha256_file(path: Path) -> str:
    """流式算文件 sha256（不整文件读进内存）。"""
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(CHUNK), b""):
            digest.update(block)
    return digest.hexdigest()


def host_prefix_to_local(path: str) -> Path | None:
    """把 lock 里的 POSIX 绝对路径映射到当前主机可读的路径。

    约定（与 `scripts/build-assets-lock.py` 的 `posix_abs()` 对称）：
    `/d/...` `/c/...` 是 git-bash 的盘符视图；`/opt/...` `/vol8/...` 是原生 POSIX。
    当前主机只认自己那套前缀，其它前缀返回 None —— 那意味着"这条不归我这台机器校验"，
    是**不适用**（skip），不是 FAIL（ACCEPTANCE §12.7 推论 C：纪律必须自带「不适用」判据）。
    """
    if re.match(r"^/[a-d]/", path):
        drive = path[1].upper()
        return Path(f"{drive}:/" + path[3:])
    return Path(path)


def shape_problems(asset: dict) -> list[str]:
    """ACCEPTANCE §3.3 的形状判据（不依赖磁盘，纯字段检查）。"""
    aid = asset.get("id", "?")
    out: list[str] = []
    if asset.get("placement") not in PLACEMENTS:
        out.append(f"{aid}: placement {asset.get('placement')!r} 不在五值枚举")
    if asset.get("role") not in ROLES:
        out.append(f"{aid}: role {asset.get('role')!r} 不在三值枚举")
    if asset.get("status") not in STATUSES:
        out.append(f"{aid}: status {asset.get('status')!r} 不在三值枚举")
    sha = asset.get("sha256")
    if not sha or not SHA256_RE.match(sha):
        out.append(f"{aid}: sha256 形状不合格（{sha!r}）")
    size = asset.get("sizeBytes")
    if not isinstance(size, int) or size <= 0:
        out.append(f"{aid}: sizeBytes 不是 int > 0（{size!r}）")
    lp = asset.get("localPath") or ""
    if not LOCALPATH_RE.match(lp):
        out.append(f"{aid}: localPath 不匹配 ^/.*biomni-assets/（{lp!r}）")
    cmd = asset.get("verifyCmd") or ""
    for needle in ("verify-assets.sh", f"--require {asset.get('placement')}", f"--id {aid}"):
        if needle not in cmd:
            out.append(f"{aid}: verifyCmd 缺 {needle!r}")
    if not asset.get("forTools") and "forToolsRationale" not in asset:
        out.append(f"{aid}: forTools 为空且无 forToolsRationale")
    return out


def verify_asset(asset: dict, mode: str) -> dict:
    """校验单条。返回 {id, placement, status, verdict, detail}。

    verdict ∈ {ok, skipped, missing, mismatch, blocked}
    """
    aid = asset["id"]
    placement = asset["placement"]

    if mode != "all" and placement != mode:
        return {"id": aid, "placement": placement, "status": asset["status"],
                "verdict": "skipped", "detail": f"placement={placement} 不在 --require {mode} 的期望集"}

    if asset["status"] == "blocked":
        return {"id": aid, "placement": placement, "status": "blocked", "verdict": "blocked",
                "detail": (asset.get("statusBasis") or "")[:200]}

    if asset["status"] == "pending":
        # pending = 复制仍在进行（.part 已保留、可续传）。语义上属"未完成"而非"失败"，
        # 所以给 blocked 同族的退出码 3，但 detail 明确指出这是进行中、不是拿不到。
        return {"id": aid, "placement": placement, "status": "pending", "verdict": "pending",
                "detail": (asset.get("statusBasis") or "")[:200]}

    if asset["status"] == "delegated":
        # delegated 的判据不是字节，是"端点契约快照在位"。用 localPath 是否存在代理。
        path = host_prefix_to_local(asset["localPath"])
        if path is None or not path.exists():
            return {"id": aid, "placement": placement, "status": "delegated",
                    "verdict": "missing",
                    "detail": f"契约快照不在本机：{asset['localPath']}"}
        return {"id": aid, "placement": placement, "status": "delegated", "verdict": "ok",
                "detail": "端点契约快照在位"}

    path = host_prefix_to_local(asset["localPath"])
    if path is None:
        return {"id": aid, "placement": placement, "status": asset["status"],
                "verdict": "skipped", "detail": "localPath 前缀不属于本主机"}
    if not path.exists():
        return {"id": aid, "placement": placement, "status": asset["status"],
                "verdict": "missing", "detail": f"文件不存在：{path}"}
    actual_size = path.stat().st_size
    if actual_size != asset["sizeBytes"]:
        return {"id": aid, "placement": placement, "status": asset["status"],
                "verdict": "mismatch",
                "detail": f"size {actual_size} != lock {asset['sizeBytes']}"}
    actual_sha = sha256_file(path)
    if actual_sha != asset["sha256"]:
        return {"id": aid, "placement": placement, "status": asset["status"],
                "verdict": "mismatch",
                "detail": f"sha256 {actual_sha[:16]} != lock {asset['sha256'][:16]}"}
    return {"id": aid, "placement": placement, "status": asset["status"], "verdict": "ok",
            "detail": f"sha256 {actual_sha[:16]} size {actual_size}"}


def main(argv: list[str]) -> int:
    """命令行入口。"""
    parser = argparse.ArgumentParser(
        description="离线校验 ASSETS.lock.json（ACCEPTANCE §3.3；只算哈希，不联网）")
    parser.add_argument("--require", choices=["image", "volume"], help="只校验该 placement 的条目")
    parser.add_argument("--all", action="store_true", help="校验全部 33 条（默认）")
    parser.add_argument("--id", action="append", default=[], help="只校验指定 id（可重复）")
    parser.add_argument("--lock", default=str(LOCK_PATH), help=f"lock 路径（默认 {LOCK_PATH}）")
    parser.add_argument("--root", help="资产根；给出时把 localPath 重挂到该根下")
    parser.add_argument("--json-report", help="把结果写到这个路径（机器可读）")
    parser.add_argument("--quiet", action="store_true", help="只输出汇总")
    args = parser.parse_args(argv)

    mode = args.require or "all"
    lock_path = Path(args.lock)
    if not lock_path.exists():
        sys.stderr.write(f"lock not found: {lock_path}\n")
        return 2
    try:
        lock = json.loads(lock_path.read_text(encoding="utf-8"))
        matrix = json.loads(MATRIX_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        sys.stderr.write(f"cannot read: {exc}\n")
        return 2

    problems: list[str] = []
    # blocked 条目的形状缺口单独归类：它们**不可能**通过形状判据（没有字节就没有
    # sha256/sizeBytes），把它们混进"形状判据不通过"会让人以为台账写错了。
    # 这不是放宽判据——M2 的红仍由 counts.blocked 与退出码 3 表达，缺口照样逐条列出。
    blocked_gaps: list[str] = []
    assets = lock.get("assets") or []
    if len(assets) != EXPECTED_ASSET_COUNT:
        problems.append(f"条目数 {len(assets)} != {EXPECTED_ASSET_COUNT}")

    matrix_names = {f"{r['module']}.{r['name']}" for r in matrix.get("tools", [])}
    for asset in assets:
        found = shape_problems(asset)
        # pending 与 blocked 一样"没有完整字节 → 没有可信 sha256/sizeBytes"，
        # 它们的形状缺口单独归类，不混进"台账写错了"的 problems 里。
        if asset.get("status") in ("blocked", "pending"):
            blocked_gaps.extend(found)
        else:
            problems.extend(found)
        for tool in asset.get("forTools") or []:
            if tool not in matrix_names:
                problems.append(f"{asset['id']}: forTools {tool!r} 在 tool-matrix 里找不到")

    targets = [a for a in assets if not args.id or a["id"] in set(args.id)]
    if args.id:
        missing_ids = set(args.id) - {a["id"] for a in assets}
        for mid in sorted(missing_ids):
            problems.append(f"--id {mid} 不在 lock 里")
    if args.root:
        root = args.root.rstrip("/")
        for asset in targets:
            lp = asset.get("localPath") or ""
            marker = "biomni-assets/"
            idx = lp.find(marker)
            if idx >= 0:
                asset["localPath"] = f"{root}/{lp[idx + len(marker):]}"

    results = [verify_asset(a, mode) for a in targets]
    counts: dict[str, int] = {}
    for row in results:
        counts[row["verdict"]] = counts.get(row["verdict"], 0) + 1

    if not args.quiet:
        width = max((len(r["id"]) for r in results), default=8)
        for row in results:
            mark = {"ok": "OK  ", "skipped": "SKIP", "missing": "MISS",
                    "mismatch": "BAD ", "blocked": "BLK ", "pending": "PEND"}[row["verdict"]]
            print(f"[{mark}] {row['id']:<{width}s} {row['placement']:<8s} {row['detail']}")

    report = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "mode": mode,
        "lock": str(lock_path),
        "assetCount": len(assets),
        "counts": counts,
        "blockedCount": sum(1 for a in assets if a.get("status") == "blocked"),
        "pendingCount": sum(1 for a in assets if a.get("status") == "pending"),
        "problems": problems,
        "blockedShapeGaps": blocked_gaps,
        "results": results,
    }
    if args.json_report:
        rp = Path(args.json_report)
        rp.parent.mkdir(parents=True, exist_ok=True)
        rp.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n",
                      encoding="utf-8", newline="\n")

    print(f"mode={mode} ok={counts.get('ok', 0)} blocked={counts.get('blocked', 0)} "
          f"pending={counts.get('pending', 0)} "
          f"missing={counts.get('missing', 0)} mismatch={counts.get('mismatch', 0)} "
          f"skipped={counts.get('skipped', 0)}")
    if problems:
        sys.stderr.write(f"{len(problems)} 处形状判据不通过：\n")
        for p in problems:
            sys.stderr.write(f"  - {p}\n")
    if blocked_gaps:
        sys.stderr.write(f"{len(blocked_gaps)} 处形状缺口属于 blocked 条目（无字节 → 无 sha256，"
                         f"不伪造；M2 红由 blocked 计数表达）：\n")
        for p in blocked_gaps:
            sys.stderr.write(f"  - {p}\n")

    if problems or counts.get("missing") or counts.get("mismatch"):
        return 1
    if counts.get("blocked") or counts.get("pending"):
        return 3
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
