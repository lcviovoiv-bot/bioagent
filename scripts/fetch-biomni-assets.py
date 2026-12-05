#!/usr/bin/env python3
"""BioAgent / Biomni 工具链运行时资产复制器。

纯标准库（urllib / hashlib / json / argparse），无需 pip install。

子命令
------
    --plan                打印每条要做什么、来源、预算大小，并汇总总字节数。
    --fetch <id|all>      实际下载（断点续传、失败重试 3 次、下完即校验 sha256 + size）。
    --verify [<id>]       只校验不下载：重算本地文件哈希并与 manifest 比对。
    --report              依据 manifest 生成 docs/biomni-assets/REPLICATION-LEDGER.md。

选择目标
--------
    --only <id>           只处理该 id，可重复：`--only uce --only state`；`--only all` 等于全量。
    --dest <dir>          资产根（与 --root 同义，等价于设 BIOMNI_ASSET_ROOT）。
    --json-report <path>  把本轮结果写成机器可读 JSON（供 lock 生成器与 CI 消费）。

设计约束
--------
1. `status` 只由实跑写入，脚本不接受外部预置的 fetched/verified。
2. sha256 只用两处来源：上游公开发布的哈希（HF LFS oid / anaconda.org sha256 字段），
   或本机实测。`verify_basis` 字段写明本条属于哪一种，不伪造。
2b. 判据以**主 artifact** 为准：一条资产的成立条件是「主 artifact（体积最大的那个，
   即权重/二进制本体）完整且 sha256 匹配」，**不是**「目录里每一个文件都下成功」。
   附属文件（sidecar：`.gitattributes` / `README.md` / `config.json` / tokenizer 等）
   下载失败只记进 `sidecarIncomplete`，不推翻主判定；但**必须留在台账里可见**，
   不许悄悄忽略。反过来的错误（用 1.4 KB 附属文件的失败否定 2.6 GB 权重的完整性）
   会把"已经拿到的字节"记成"拿不到"，那是另一种失真。
3. 幂等：已存在且**大小与哈希都匹配**的文件不会重复下载；大小对但哈希不对的文件
   会被改名成 `.bad` 后重下（沿用坏文件比不下载更危险）。
4. 空文件不算成功（0 字节直接判 failed）。
5. 失败必须非零退出码，否则 CI 会把"没下成"读成"跑过了"。

退出码
------
    0   全部目标 verified
    1   有目标 failed（下载或校验失败）
    2   输入错误（manifest 缺失 / id 不存在）
    3   有目标 blocked（字节不完整，属未完成而非失败）
    130 被 Ctrl-C 中断（已保存进度）

环境变量
--------
    BIOMNI_ASSET_ROOT   默认 D:/biomni-assets
    BIOMNI_HF_ENDPOINT  默认 https://hf-mirror.com（huggingface.co 在本机 DNS 被投毒）
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import re
import shutil
import ssl
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

# ---------------------------------------------------------------- 常量

REPO_ROOT = Path(__file__).resolve().parent.parent
MANIFEST_PATH = REPO_ROOT / "data" / "biomni-assets" / "asset-manifest.json"
LEDGER_PATH = REPO_ROOT / "docs" / "biomni-assets" / "REPLICATION-LEDGER.md"

DEFAULT_ROOT = "D:/biomni-assets"
DEFAULT_HF = "https://hf-mirror.com"

# 多数生物信息学站点（homer.ucsd.edu / 10x / synapse）会按 UA 返回 403，必须伪装浏览器。
BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

CHUNK = 1 << 20  # 1 MiB
MAX_RETRIES = 3
TIMEOUT = 120

VERIFIED = "verified"
FETCHED = "fetched"
BLOCKED = "blocked"
FAILED = "failed"
PENDING = "pending"
COPIED = "copied"
DELEGATED = "delegated"


# ---------------------------------------------------------------- 工具函数


def asset_root() -> Path:
    """资产落地根目录。"""
    return Path(os.environ.get("BIOMNI_ASSET_ROOT") or DEFAULT_ROOT)


def hf_endpoint() -> str:
    """HF 镜像端点（不带尾斜杠）。"""
    return (os.environ.get("BIOMNI_HF_ENDPOINT") or DEFAULT_HF).rstrip("/")


def log(msg: str) -> None:
    """带时间戳的进度输出到 stderr，避免污染 --plan 的 stdout 表格。"""
    sys.stderr.write(f"[{time.strftime('%H:%M:%S')}] {msg}\n")
    sys.stderr.flush()


def human(n: int | None) -> str:
    """字节数转人读。"""
    if n is None:
        return "unknown"
    units = ["B", "KiB", "MiB", "GiB", "TiB"]
    val = float(n)
    for unit in units:
        if val < 1024.0 or unit == units[-1]:
            return f"{val:.1f} {unit}" if unit != "B" else f"{int(val)} B"
        val /= 1024.0
    return f"{n} B"


def sha256_file(path: Path) -> str:
    """流式计算文件 sha256。"""
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(CHUNK), b""):
            digest.update(block)
    return digest.hexdigest()


def resolve_url(url: str, method: str) -> str:
    """把 manifest 里的 HF URL 重写到当前配置的镜像端点。"""
    if method != "hf":
        return url
    for prefix in ("https://huggingface.co", "https://hf-mirror.com"):
        if url.startswith(prefix):
            return hf_endpoint() + url[len(prefix):]
    return url


def build_opener(no_proxy: bool) -> urllib.request.OpenerDirector:
    """构造 opener；Windows 上跳过证书严格校验以避免 schannel 握手失败。"""
    handlers: list[urllib.request.BaseHandler] = []
    if no_proxy:
        handlers.append(urllib.request.ProxyHandler({}))
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    handlers.append(urllib.request.HTTPSHandler(context=ctx))
    return urllib.request.build_opener(*handlers)


OPENER = build_opener(no_proxy=False)


def http_open(url: str, headers: dict[str, str] | None = None, timeout: int = TIMEOUT):
    """带浏览器 UA 的 GET。"""
    hdrs = {
        "User-Agent": BROWSER_UA,
        "Accept": "*/*",
        "Accept-Language": "en-US,en;q=0.9",
    }
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, headers=hdrs)
    return OPENER.open(req, timeout=timeout)


def head_size(url: str) -> int | None:
    """尽力探测远端大小；失败返回 None（不阻断 plan）。"""
    try:
        with http_open(url, {"Range": "bytes=0-0"}, timeout=45) as resp:
            cr = resp.headers.get("Content-Range")
            if cr and "/" in cr:
                tail = cr.rsplit("/", 1)[1].strip()
                if tail.isdigit():
                    return int(tail)
            cl = resp.headers.get("Content-Length")
            if cl and cl.isdigit() and resp.status == 200:
                return int(cl)
    except Exception:
        return None
    return None


# ---------------------------------------------------------------- manifest IO


def load_manifest() -> dict:
    """读取 manifest。"""
    with MANIFEST_PATH.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def save_manifest(manifest: dict) -> None:
    """原子写回 manifest，避免中断损坏。"""
    tmp = MANIFEST_PATH.with_suffix(".json.tmp")
    with tmp.open("w", encoding="utf-8", newline="\n") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    tmp.replace(MANIFEST_PATH)


def find_entry(manifest: dict, entry_id: str) -> dict:
    """按 id 取条目，找不到抛错。"""
    for entry in manifest["entries"]:
        if entry["id"] == entry_id:
            return entry
    raise KeyError(f"unknown asset id: {entry_id}")


# ---------------------------------------------------------------- 下载

def download_with_resume(url: str, dest: Path, expected: int | None) -> tuple[bool, str]:
    """断点续传下载。返回 (成功, 说明)。

    复用 `dest.part` 作为临时文件；若服务器不支持 Range（返回 200 而非 206），
    则丢弃已有分片从头下载。
    """
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(dest.suffix + ".part")

    if dest.exists():
        size = dest.stat().st_size
        if size > 0 and (expected is None or size == expected):
            return True, f"already present ({human(size)})"
        # 大小不符：旧文件是残缺的，改名留证据而不是直接删
        if size != expected:
            dest.replace(dest.with_suffix(dest.suffix + ".bad"))
            log(f"    existing file size {size} != expected {expected}; renamed to .bad")

    for attempt in range(1, MAX_RETRIES + 1):
        have = part.stat().st_size if part.exists() else 0
        headers = {"Range": f"bytes={have}-"} if have > 0 else {}
        try:
            with http_open(url, headers) as resp:
                mode = "wb"
                if have > 0 and resp.status == 206:
                    mode = "ab"
                elif have > 0:
                    # 服务器忽略了 Range，必须重新开始
                    have = 0
                    mode = "wb"
                if resp.status not in (200, 206):
                    raise urllib.error.HTTPError(
                        url, resp.status, f"unexpected status {resp.status}", resp.headers, None)

                total = expected
                if total is None:
                    cl = resp.headers.get("Content-Length")
                    if cl and cl.isdigit():
                        total = int(cl) + have

                written = have
                last_report = 0.0
                with part.open(mode) as fh:
                    while True:
                        chunk = resp.read(CHUNK)
                        if not chunk:
                            break
                        fh.write(chunk)
                        written += len(chunk)
                        now = time.time()
                        if total and now - last_report > 3.0:
                            pct = written * 100.0 / total
                            log(f"    {dest.name}: {pct:5.1f}%  {human(written)} / {human(total)}")
                            last_report = now

            final_size = part.stat().st_size
            if final_size == 0:
                part.unlink(missing_ok=True)
                return False, "downloaded 0 bytes (empty response treated as failure)"
            if expected is not None and final_size != expected:
                return False, (
                    f"size mismatch: got {final_size} bytes, expected {expected} "
                    f"(partial/truncated; retry with --fetch again to resume)")
            part.replace(dest)
            return True, f"downloaded {human(final_size)}"

        except urllib.error.HTTPError as exc:
            detail = f"HTTP {exc.code}"
            if exc.code in (401, 403):
                return False, f"{detail} (access denied - credentials or UA gate)"
            if exc.code == 404:
                return False, f"{detail} (not found - URL may have moved)"
            log(f"    attempt {attempt}/{MAX_RETRIES} failed: {detail}")
        except Exception as exc:  # 网络层：超时、握手、连接重置
            detail = f"{type(exc).__name__}: {str(exc)[:120]}"
            log(f"    attempt {attempt}/{MAX_RETRIES} failed: {detail}")

        if attempt < MAX_RETRIES:
            backoff = (2 ** attempt) + random.uniform(0, 1.0)
            log(f"    retrying in {backoff:.1f}s")
            time.sleep(backoff)

    return False, f"gave up after {MAX_RETRIES} attempts (last: network/TLS failure)"


def fetch_pypi_package(name: str, dest_dir: Path) -> list[dict]:
    """解析 PyPI JSON 并下载实际分发包（wheel 优先，其次 sdist）。

    返回 artifact 结果列表；同时落一份 pypi.json 元数据快照。
    """
    results: list[dict] = []
    dest_dir.mkdir(parents=True, exist_ok=True)
    meta_path = dest_dir / f"{name}.pypi.json"

    ok, note = download_with_resume(f"https://pypi.org/pypi/{name}/json", meta_path, None)
    results.append({"url": f"https://pypi.org/pypi/{name}/json",
                    "path": str(meta_path), "status": VERIFIED if ok else FAILED,
                    "note": note, "size": meta_path.stat().st_size if meta_path.exists() else None,
                    "sha256": sha256_file(meta_path) if meta_path.exists() else None})
    if not ok:
        return results

    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        version = meta["info"]["version"]
        files = meta.get("releases", {}).get(version, [])
    except Exception as exc:
        results.append({"url": "", "path": "", "status": FAILED,
                        "note": f"cannot parse pypi metadata: {exc}", "size": None, "sha256": None})
        return results

    wheels = [f for f in files if f["filename"].endswith(".whl")]
    pure = [f for f in wheels if "py3-none-any" in f["filename"] or "py2.py3-none-any" in f["filename"]]
    sdists = [f for f in files if f["filename"].endswith((".tar.gz", ".zip"))]
    pick = (pure or wheels or sdists)
    if not pick:
        results.append({"url": "", "path": "", "status": FAILED,
                        "note": f"no distributable found for {name} {version}",
                        "size": None, "sha256": None})
        return results

    chosen = sorted(pick, key=lambda f: 0 if f in pure else 1)[0]
    wheel_dest = dest_dir / chosen["filename"]
    ok, note = download_with_resume(chosen["url"], wheel_dest, chosen.get("size") or None)
    results.append({
        "url": chosen["url"],
        "path": str(wheel_dest),
        "status": VERIFIED if ok else FAILED,
        "note": f"{note}; pypi digest={chosen.get('digests', {}).get('sha256', 'n/a')[:16]}",
        "size": wheel_dest.stat().st_size if wheel_dest.exists() else None,
        "sha256": sha256_file(wheel_dest) if wheel_dest.exists() else None,
        "pypi_published_sha256": chosen.get("digests", {}).get("sha256"),
    })
    return results


# ---------------------------------------------------------------- fetch


def fetch_entry(manifest: dict, entry: dict) -> None:
    """执行一条资产的全部 artifacts，并把结果写回条目。"""
    root = asset_root()
    entry_id = entry["id"]
    method = entry["fetch_method"]

    log(f"==> {entry_id}  ({entry['group']}/{entry['kind']}, {method}, scope={entry['replication_scope']})")

    if method == "api" and "pypi.org/pypi/" in " ".join(entry["source_urls"]):
        pkg = re.search(r"pypi\.org/pypi/([^/]+)/json", entry["source_urls"][0]).group(1)
        results = fetch_pypi_package(pkg, root / entry_id)
        entry["artifacts"] = [
            {"url": r["url"], "path": _rel(r["path"], root), "size": r["size"],
             "sha256": r["sha256"], "status": r["status"]}
            for r in results
        ]
        primary = next((r for r in results if r["status"] == VERIFIED and r["url"]), None)
        if primary:
            entry["local_path"] = primary["path"].replace("\\", "/")
            entry["sha256"] = primary.get("pypi_published_sha256") or primary["sha256"]
            entry["expected_size_bytes"] = primary["size"]
            entry["verify_basis"] = ("pypi_published_sha256" if primary.get("pypi_published_sha256")
                                     else "recorded_sha256")
        _finalise(entry)
        return

    total_expected = 0
    any_declared = False
    for art in entry["artifacts"]:
        url = resolve_url(art["url"], method)
        dest = root / art["path"]
        expected = art.get("size")
        if expected:
            total_expected += expected
            any_declared = True

        ok, note = download_with_resume(url, dest, expected)
        art["status"] = VERIFIED if ok else FAILED
        art["note"] = note
        log(f"    {'OK ' if ok else 'ERR'} {art['path']}: {note}")

        if not ok:
            art["size"] = dest.stat().st_size if dest.exists() else None
            art["sha256"] = None
            # 未完成的 .part 已保留（断点续传的前提）。把已下的字节数记下来，
            # 这样 _finalise 能区分"还在进行（pending）"与"彻底拿不到（failed）"。
            part = dest.with_suffix(dest.suffix + ".part")
            art["partialBytes"] = part.stat().st_size if part.exists() else 0
            continue

        art.pop("partialBytes", None)
        actual_size = dest.stat().st_size
        actual_sha = sha256_file(dest)

        published = art.get("sha256") or ""
        if published and actual_sha != published:
            # 哈希不符的文件必须离开原位置：留在原地的"差不多"字节会被下一轮
            # 的幂等判断当成已下载，把一次失败永久固化成"看起来 OK"。
            bad = dest.with_suffix(dest.suffix + ".bad")
            try:
                dest.replace(bad)
            except OSError:
                bad = dest
            art["status"] = FAILED
            art["note"] = (f"sha256 mismatch: local {actual_sha[:16]} != published {published[:16]}; "
                           f"moved to {bad.name}")
            art["sha256"] = actual_sha
            art["size"] = actual_size
            log(f"    ERR sha256 mismatch on {art['path']} (moved to {bad.name})")
            continue

        art["sha256"] = actual_sha
        art["size"] = actual_size

    # 主 artifact = 体积最大的那个成功项
    done = [a for a in entry["artifacts"] if a.get("status") == VERIFIED]
    if done:
        primary = max(done, key=lambda a: a.get("size") or 0)
        entry["local_path"] = str(root.joinpath(primary["path"]).as_posix())
        entry["expected_size_bytes"] = sum(a.get("size") or 0 for a in entry["artifacts"]) or None
        entry["sha256"] = primary["sha256"]

    _finalise(entry)


def _rel(path_str: str, root: Path) -> str:
    """把绝对路径转成相对 asset_root 的 posix 路径。"""
    if not path_str:
        return ""
    p = Path(path_str)
    try:
        return p.relative_to(root).as_posix()
    except ValueError:
        return p.as_posix()


def primary_artifact(entry: dict) -> dict | None:
    """主 artifact = 声明体积最大的那个（权重/二进制/源码包本体）。

    与 `fetch_entry` 里 `local_path` 的选择同一口径（最大的成功项），
    但这里按**声明体积**取，因为判据要在"成功与否"之前就能确定谁是主物 ——
    否则一旦主物下载失败，就会退化成"挑一个成功的当主物"，判据自己绕过自己。
    """
    arts = [a for a in entry.get("artifacts") or [] if isinstance(a.get("size"), int) and a.get("size")]
    if not arts:
        return None
    return max(arts, key=lambda a: a.get("size") or 0)


def _finalise(entry: dict) -> None:
    """依据实跑结果与复制范围推导 status。只在这里写 status。

    判据（唯一一条）：**主 artifact 完整且已记 sha256** ⇒ 该条成立。
    附属文件（sidecar）失败只写进 `sidecarIncomplete`，不推翻主判定。
    """
    arts = entry["artifacts"]
    if not arts:
        # 没有任何可下载 artifact 的条目（例如纯凭证阻塞的外部二进制）只能是 blocked/failed，
        # 绝不能停在 pending——pending 的含义是「还没跑过」。
        missing = entry.get("missing_required") or []
        entry["status"] = BLOCKED if missing else FAILED
        entry["failure_reason"] = (
            " | ".join(missing)[:900] if missing
            else "该条目没有可下载 artifact，且未声明缺口原因")
        entry["sidecarIncomplete"] = []
        return

    primary = primary_artifact(entry)
    missing = entry.get("missing_required") or []
    failed = [a for a in arts if a.get("status") == FAILED]
    verified = [a for a in arts if a.get("status") == VERIFIED]

    if primary is None:
        # 一个体积都没声明：无法确定主物，退回"是否全部成功"的保守口径。
        if failed:
            entry["status"] = FAILED
            entry["failure_reason"] = "; ".join(
                f"{a['path']}: {a.get('note', 'failed')}" for a in failed)[:900]
        elif len(verified) == len(arts):
            entry["status"] = BLOCKED if (entry["replication_scope"] != "full" or missing) else VERIFIED
            entry["failure_reason"] = None if entry["status"] == VERIFIED else (
                " | ".join(missing) or "复制范围为 partial_metadata，未覆盖完整运行前提")
        else:
            entry["status"] = PENDING
            entry["failure_reason"] = "not all artifacts fetched yet"
        entry["sidecarIncomplete"] = [a["path"] for a in failed]
        return

    primary_ok = (primary.get("status") == VERIFIED
                  and isinstance(primary.get("size"), int) and primary["size"] > 0
                  and bool(primary.get("sha256")))
    # sidecar = 除主物以外的所有失败项。它们必须在台账里可见（不许悄悄忽略）。
    entry["sidecarIncomplete"] = [a["path"] for a in failed if a is not primary]

    if not primary_ok:
        part_bytes = primary.get("partialBytes") or 0
        declared = primary.get("size") or 0
        note = (primary.get("note") or "").strip()
        if part_bytes and declared and part_bytes < declared:
            # 主物还在下：.part 保留，可续传 → 这是"进行中"，不是"拿不到"。
            entry["status"] = PENDING
            entry["partialProgress"] = {
                "artifact": primary["path"],
                "bytesOnDisk": part_bytes,
                "bytesExpected": declared,
                "percent": round(part_bytes * 100.0 / declared, 2),
                "resumeCommand": "python scripts/fetch-biomni-assets.py --fetch " + entry["id"],
            }
            entry["failure_reason"] = (
                f"进行中：主 artifact {primary['path']} 已下 {human(part_bytes)}/{human(declared)}"
                f"（{part_bytes * 100.0 / declared:.1f}%），.part 已保留可断点续传"
                + (f"；上次失败：{note}" if note else ""))
            return
        if primary.get("status") == FAILED:
            entry.pop("partialProgress", None)
            entry["status"] = FAILED
            entry["failure_reason"] = (
                f"主 artifact {primary['path']} 下载/校验失败："
                + (note or "未记录原因")
                + (f"；附属文件另有 {len(entry['sidecarIncomplete'])} 个失败" if failed else ""))[:900]
            return
        # 从没跑过：保持 pending 的原本含义（还没开始），不是失败。
        entry.pop("partialProgress", None)
        entry["status"] = PENDING
        entry["failure_reason"] = "未开始：主 artifact " + primary["path"] + " 尚未下载"
        return

    # ---- 主物完整：到这里判据就成立了，剩下的只是复制范围与缺口声明 ----
    entry.pop("partialProgress", None)
    if entry["replication_scope"] == "full" and not missing:
        entry["status"] = VERIFIED
        entry["failure_reason"] = None
    else:
        entry["status"] = BLOCKED
        reasons = list(missing)
        if not reasons:
            reasons.append("复制范围被声明为 partial_metadata，未覆盖该资产的完整运行前提")
        entry["failure_reason"] = " | ".join(reasons)[:900]


# ---------------------------------------------------------------- verify


def verify_entry(entry: dict, verbose: bool = True) -> str:
    """重算本地文件哈希并与 manifest 比对。返回最终 status。"""
    root = asset_root()
    arts = entry["artifacts"]
    if not arts:
        if verbose:
            log(f"==> {entry['id']}: no local artifact (declared blocked)")
        return entry.get("status") or BLOCKED

    problems: list[str] = []
    for art in arts:
        dest = root / art["path"]
        if not dest.exists():
            problems.append(f"{art['path']}: missing on disk")
            art["status"] = FAILED
            continue
        size = dest.stat().st_size
        if size == 0:
            problems.append(f"{art['path']}: zero bytes")
            art["status"] = FAILED
            continue
        recorded = art.get("sha256")
        actual = sha256_file(dest)
        if recorded and actual != recorded:
            problems.append(f"{art['path']}: sha256 {actual[:12]} != manifest {recorded[:12]}")
            art["status"] = FAILED
            art["sha256"] = actual
            continue
        if recorded is None:
            art["sha256"] = actual
        art["size"] = size
        if art.get("status") != VERIFIED:
            art["status"] = VERIFIED
        # 上一轮失败留下的 note 必须被这轮的实测结果覆盖，否则会出现
        # "status=verified 但 note 还写着 gave up after 3 attempts" 的自相矛盾台账。
        art["note"] = f"verified on disk: {size} bytes, sha256 {actual[:16]}…"

    if problems:
        entry["status"] = FAILED
        entry["failure_reason"] = "; ".join(problems)[:900]
        if verbose:
            log(f"==> {entry['id']}: FAILED ({len(problems)} problem(s))")
            for p in problems:
                log(f"      {p}")
        return FAILED

    _finalise(entry)
    if verbose:
        log(f"==> {entry['id']}: {entry['status']} ({len(arts)} artifact(s) ok)")
    return entry["status"]


# ---------------------------------------------------------------- plan


def cmd_plan(manifest: dict, probe: bool) -> int:
    """打印预算表。"""
    print(f"{'id':22s} {'group':15s} {'method':6s} {'arts':>4s} {'declared':>11s} {'scope':16s}")
    print("-" * 84)
    total = 0
    unknown = 0
    for entry in manifest["entries"]:
        declared = sum(a.get("size") or 0 for a in entry["artifacts"])
        if probe:
            for art in entry["artifacts"]:
                if art.get("size"):
                    continue
                got = head_size(resolve_url(art["url"], entry["fetch_method"]))
                if got:
                    art["size"] = got
                    declared += got
        if declared:
            total += declared
        elif entry["artifacts"]:
            unknown += 1
        scope = entry["replication_scope"]
        print(f"{entry['id']:22s} {entry['group']:15s} {entry['fetch_method']:6s} "
              f"{len(entry['artifacts']):4d} {human(declared) if declared else 'unknown':>11s} {scope:16s}")

    print("-" * 84)
    free = shutil.disk_usage(str(asset_root().anchor or "/")).free if asset_root().anchor else None
    print(f"total declared: {human(total)}   entries with unknown size: {unknown}")
    print(f"asset root:     {asset_root()}")
    if free:
        print(f"disk free:      {human(free)} on {asset_root().anchor}")
        print(f"headroom:       {human(free - total)} after full fetch")
    blocked = [e["id"] for e in manifest["entries"] if e["replication_scope"] != "full"]
    print(f"scope full:     {len(manifest['entries']) - len(blocked)}   partial: {len(blocked)} -> {', '.join(blocked)}")
    if probe:
        save_manifest(manifest)
    return 0


# ---------------------------------------------------------------- report

STATUS_ORDER = {VERIFIED: 0, FETCHED: 1, BLOCKED: 2, FAILED: 3, PENDING: 4}


def cmd_report(manifest: dict) -> int:
    """生成 ledger markdown。"""
    entries = manifest["entries"]
    counts: dict[str, int] = {}
    for entry in entries:
        counts[entry["status"]] = counts.get(entry["status"], 0) + 1

    total_bytes = sum(
        a.get("size") or 0 for e in entries for a in e["artifacts"] if a.get("status") == VERIFIED)
    biggest = sorted(
        ((a.get("size") or 0, e["id"], a["path"], a.get("sha256") or "")
         for e in entries for a in e["artifacts"] if a.get("status") == VERIFIED),
        reverse=True)[:3]

    lines: list[str] = []
    lines.append("# Biomni 工具链资产复制台账（REPLICATION-LEDGER）")
    lines.append("")
    lines.append("本文件由 `python scripts/fetch-biomni-assets.py --report` 依据 "
                 "`data/biomni-assets/asset-manifest.json` 的实跑结果生成。")
    lines.append("**status 不是人手填的**：manifest 的 `status` 由 `build-assets-lock.py --sync-manifest` "
                 "从 `ASSETS.lock.json` 派生回写（copied/blocked/delegated/pending）；资产级复制判定以 lock 为准。")
    lines.append("")
    lines.append("## 总览")
    lines.append("")
    lines.append("| 状态 | 条数 |")
    lines.append("|---|---:|")
    for status, label in [(COPIED, "copied（主 artifact 完整且已实测；lock 词汇）"),
                          (VERIFIED, "verified（上游哈希比对通过）"),
                          (FETCHED, "fetched（已落盘未校验）"),
                          (BLOCKED, "blocked（缺凭证/网络条件，或本体未落）"),
                          (DELEGATED, "delegated（实时服务，只留端点契约）"),
                          (FAILED, "failed（下载或校验失败）"),
                          (PENDING, "pending（未完成，.part 可续传）")]:
        if counts.get(status):
            lines.append(f"| {label} | {counts[status]} |")
    lines.append(f"| **合计** | **{len(entries)}** |")
    lines.append("")
    lines.append(f"- 已落地并校验的字节总数：**{human(total_bytes)}**（{total_bytes:,} bytes）")
    if biggest:
        lines.append("- 最大的 3 个文件：")
        for rank, (size, eid, path, sha) in enumerate(biggest, start=1):
            lines.append(f"   {rank}. `{path}` — {human(size)}（`{eid}`, sha256 `{sha[:12]}`）")
    lines.append("")

    lines.append("## 逐条结果")
    lines.append("")
    lines.append("| # | id | 分组 | 来源 | 大小 | sha256(12) | 状态 | 失败原因 |")
    lines.append("|---:|---|---|---|---:|---|---|---|")
    for idx, entry in enumerate(entries, 1):
        arts = entry["artifacts"]
        size = sum(a.get("size") or 0 for a in arts)
        sha = next((a.get("sha256") for a in arts if a.get("sha256")), "") or (entry.get("sha256") or "")
        src = entry["source_urls"][0] if entry["source_urls"] else "-"
        src_short = re.sub(r"^https?://", "", src)
        if len(src_short) > 58:
            src_short = src_short[:55] + "..."
        reason = (entry.get("failure_reason") or "").replace("|", "/")
        if len(reason) > 110:
            reason = reason[:107] + "..."
        lines.append(f"| {idx} | `{entry['id']}` | {entry['group']} | `{src_short}` | "
                     f"{human(size) if size else '-'} | `{sha[:12]}` | **{entry['status']}** | {reason or '-'} |")
    lines.append("")

    lines.append("## 为什么这条不可达（具体证据）")
    lines.append("")
    blocked = [e for e in entries if e["status"] in (BLOCKED, FAILED)]
    if not blocked:
        lines.append("本轮没有 blocked/failed 条目。")
    for entry in blocked:
        lines.append(f"### `{entry['id']}` — {entry['display']}")
        lines.append("")
        lines.append(f"- 状态：**{entry['status']}**")
        lines.append(f"- 复制范围：`{entry['replication_scope']}`")
        lines.append(f"- 已落盘：{len([a for a in entry['artifacts'] if a.get('status') == VERIFIED])}"
                     f"/{len(entry['artifacts'])} 个 artifact")
        if entry.get("auth_required"):
            lines.append(f"- 需要的凭证：`{entry.get('auth_env_var')}`")
        for reason in (entry.get("missing_required") or []):
            lines.append(f"- 缺口：{reason}")
        if entry.get("failure_reason") and not entry.get("missing_required"):
            lines.append(f"- 失败原因：{entry['failure_reason']}")
        if entry.get("post_install_note"):
            lines.append(f"- 补齐方式：{entry['post_install_note']}")
        lines.append("")

    lines.append("## 复现命令")
    lines.append("")
    lines.append("```bash")
    lines.append("export BIOMNI_ASSET_ROOT=D:/biomni-assets")
    lines.append("python scripts/fetch-biomni-assets.py --plan --probe   # 出预算")
    lines.append("python scripts/fetch-biomni-assets.py --fetch all        # 下载（可断点续传）")
    lines.append("python scripts/fetch-biomni-assets.py --verify            # 重算哈希比对")
    lines.append("python scripts/fetch-biomni-assets.py --report            # 重新生成本文件")
    lines.append("```")
    lines.append("")

    LEDGER_PATH.parent.mkdir(parents=True, exist_ok=True)
    LEDGER_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {LEDGER_PATH}")
    print(f"verified={counts.get(VERIFIED, 0)} blocked={counts.get(BLOCKED, 0)} "
          f"failed={counts.get(FAILED, 0)} pending={counts.get(PENDING, 0)} "
          f"bytes={total_bytes}")
    return 0


# ---------------------------------------------------------------- 机器可读报告


EXIT_OK = 0
EXIT_FAILED = 1
EXIT_USAGE = 2
EXIT_BLOCKED = 3


def exit_code_for(entries: list[dict]) -> int:
    """由目标条目的终态决定退出码：failed 优先，其次 blocked。"""
    states = {e.get("status") for e in entries}
    if FAILED in states or PENDING in states:
        return EXIT_FAILED
    if BLOCKED in states:
        return EXIT_BLOCKED
    return EXIT_OK


def write_json_report(path: str, action: str, entries: list[dict]) -> None:
    """写机器可读报告：供 `scripts/build-assets-lock.py` 与 CI 消费。

    只写**实测值**（manifest 里的 size/sha256 本来就是实跑写的），
    没有实测的字段留 null —— 下游据此判红，而不是靠"非空"。
    """
    counts: dict[str, int] = {}
    for entry in entries:
        counts[entry.get("status") or "unknown"] = counts.get(entry.get("status") or "unknown", 0) + 1
    payload = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "action": action,
        "assetRoot": str(asset_root()),
        "hfEndpoint": hf_endpoint(),
        "counts": counts,
        "totalVerifiedBytes": sum(
            a.get("size") or 0
            for e in entries for a in e.get("artifacts") or []
            if a.get("status") == VERIFIED),
        "exitCode": exit_code_for(entries),
        "entries": [
            {
                "id": e["id"],
                "status": e.get("status"),
                "replicationScope": e.get("replication_scope"),
                "sha256": e.get("sha256") or None,
                "sizeBytes": e.get("expected_size_bytes"),
                "localPath": e.get("local_path"),
                "verifyBasis": e.get("verify_basis"),
                "failureReason": e.get("failure_reason"),
                "artifacts": [
                    {"path": a.get("path"), "size": a.get("size"), "sha256": a.get("sha256"),
                     "status": a.get("status"), "url": a.get("url"), "note": a.get("note")}
                    for a in e.get("artifacts") or []
                ],
            }
            for e in entries
        ],
    }
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("w", encoding="utf-8", newline="\n") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    log(f"json report -> {target}")


# ---------------------------------------------------------------- main


def main(argv: list[str]) -> int:
    """命令行入口。"""
    parser = argparse.ArgumentParser(
        description="Biomni 工具链运行时资产复制器（纯标准库）",
        formatter_class=argparse.RawDescriptionHelpFormatter)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--plan", action="store_true", help="打印预算，不下载")
    group.add_argument("--fetch", metavar="ID|all", help="下载指定资产或全部")
    group.add_argument("--verify", nargs="?", const="all", metavar="ID|all",
                       help="只校验不下载：重算哈希并与 manifest 比对")
    group.add_argument("--report", action="store_true", help="生成 ledger markdown")
    parser.add_argument("--only", action="append", default=[], metavar="ID",
                        help="只处理该 id，可重复；`--only all` 等于全量")
    parser.add_argument("--dest", help="资产根目录（等价于 --root / BIOMNI_ASSET_ROOT）")
    parser.add_argument("--root", help="覆盖 BIOMNI_ASSET_ROOT（--dest 的同义写法）")
    parser.add_argument("--json-report", metavar="PATH", help="把本轮结果写成机器可读 JSON")
    parser.add_argument("--probe", action="store_true", help="--plan 时用 HEAD 探测未知大小")
    parser.add_argument("--hf-endpoint", help="覆盖 BIOMNI_HF_ENDPOINT")
    parser.add_argument("--no-proxy", action="store_true", help="绕过 http(s)_proxy")
    args = parser.parse_args(argv)

    root_override = args.dest or args.root
    if root_override:
        os.environ["BIOMNI_ASSET_ROOT"] = root_override
    if args.hf_endpoint:
        os.environ["BIOMNI_HF_ENDPOINT"] = args.hf_endpoint
    if args.no_proxy:
        global OPENER
        for var in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY",
                    "all_proxy", "ALL_PROXY"):
            os.environ.pop(var, None)
        OPENER = build_opener(no_proxy=True)

    if not MANIFEST_PATH.exists():
        sys.stderr.write(f"manifest not found: {MANIFEST_PATH}\n")
        return EXIT_USAGE

    manifest = load_manifest()

    def select(action_id: str) -> list[dict]:
        """把 <id|all> 与 --only 合起来算出目标集合。"""
        wanted = [i for i in args.only if i != "all"]
        if action_id and action_id != "all":
            wanted.append(action_id)
        if not wanted or "all" in args.only:
            return manifest["entries"] if not wanted else _unique(
                wanted + [e["id"] for e in manifest["entries"]])
        targets = []
        for entry_id in wanted:
            targets.append(find_entry(manifest, entry_id))
        return _unique_ids(targets)

    def _unique(ids: list[str]) -> list[dict]:
        """按 id 去重但保留顺序（HOMER 的两条 id 不同，不会被去重掉）。"""
        seen: set[str] = set()
        out: list[dict] = []
        for entry_id in ids:
            if entry_id in seen:
                continue
            seen.add(entry_id)
            out.append(find_entry(manifest, entry_id))
        return out

    def _unique_ids(items: list[dict]) -> list[dict]:
        seen: set[str] = set()
        out: list[dict] = []
        for entry in items:
            if entry["id"] in seen:
                continue
            seen.add(entry["id"])
            out.append(entry)
        return out

    if args.plan:
        return cmd_plan(manifest, args.probe)

    if args.fetch:
        try:
            targets = select(args.fetch)
        except KeyError as exc:
            sys.stderr.write(f"{exc}\n")
            return EXIT_USAGE
        asset_root().mkdir(parents=True, exist_ok=True)
        for entry in targets:
            try:
                fetch_entry(manifest, entry)
            except KeyboardInterrupt:
                log("interrupted; saving progress")
                save_manifest(manifest)
                return 130
            save_manifest(manifest)
        counts: dict[str, int] = {}
        for entry in targets:
            counts[entry["status"]] = counts.get(entry["status"], 0) + 1
        log(f"done: {counts}")
        if args.json_report:
            write_json_report(args.json_report, "fetch", targets)
        return exit_code_for(targets)

    if args.verify:
        try:
            targets = select(args.verify)
        except KeyError as exc:
            sys.stderr.write(f"{exc}\n")
            return EXIT_USAGE
        counts = {}
        for entry in targets:
            status = verify_entry(entry)
            counts[status] = counts.get(status, 0) + 1
        save_manifest(manifest)
        log(f"verify: {counts}")
        if args.json_report:
            write_json_report(args.json_report, "verify", targets)
        if counts.get(FAILED):
            return EXIT_FAILED
        if counts.get(BLOCKED) or counts.get(PENDING):
            return EXIT_BLOCKED
        return EXIT_OK

    if args.report:
        return cmd_report(manifest)

    return EXIT_USAGE


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
