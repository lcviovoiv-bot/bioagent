#!/usr/bin/env python3
"""Rebuild processed chem-list JSON from data/chem-lists/raw/ mirrors.

Requires: raw/whp2015.html, raw/yzb2021.html (optional).
Other lists (YZD/TEGUAN) are encoded from official gazettes in this script's
companion generation — prefer re-running the agent pipeline or editing JSON
directly. This script focuses on WHP Excel-CAS repair + JUDU/IECSC refresh.

Usage: python3 scripts/build-chem-lists.py
"""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "chem-lists"
RAW = OUT / "raw"
CAS_RE = re.compile(r"\d{2,7}-\d{2}-\d")


def normalize_cas(raw: str) -> str:
    s = str(raw or "").strip().replace(" ", "").replace("–", "-").replace("—", "-").replace("−", "-")
    m = re.fullmatch(r"(\d{2,7})-(\d{2})-(\d)", s)
    return f"{m.group(1)}-{m.group(2)}-{m.group(3)}" if m else ""


def repair_excel_cas(raw: str) -> str:
    """Fix Excel date-mangled CAS like 1975-5-8 -> 75-05-8."""
    s = str(raw or "").strip().replace(" ", "")
    if normalize_cas(s):
        return normalize_cas(s)
    m = re.fullmatch(r"19(\d{2})-(\d{1,2})-(\d{1,2})", s)
    if m:
        candidate = f"{m.group(1)}-{int(m.group(2)):02d}-{m.group(3)}"
        if normalize_cas(candidate):
            return normalize_cas(candidate)
    m2 = re.fullmatch(r"(\d{2,7})-(\d{1,2})-(\d)", s)
    if m2:
        candidate = f"{m2.group(1)}-{int(m2.group(2)):02d}-{m2.group(3)}"
        if normalize_cas(candidate):
            return normalize_cas(candidate)
    return ""


def strip_tags(s: str) -> str:
    return re.sub(r"<[^>]+>", "", s or "").replace("&nbsp;", " ").strip()


def expand(entries: list[dict]) -> list[dict]:
    out: list[dict] = []
    for e in entries:
        cases = e.get("casAll") or ([e["casNormalized"]] if e.get("casNormalized") else [])
        cases = [c for c in cases if c]
        if not cases:
            out.append({**e, "casNormalized": "", "casAll": []})
            continue
        for c in cases:
            out.append({**e, "casNormalized": c, "casAll": [c]})
    return out


def rebuild_whp() -> list[dict]:
    html = (RAW / "whp2015.html").read_text("utf-8", errors="ignore")
    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", html, re.I | re.S)
    whp: list[dict] = []
    for r in rows:
        cells = [strip_tags(c) for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", r, re.I | re.S)]
        if len(cells) < 4:
            continue
        seq, name, alias, cas = cells[0], cells[1], cells[2], cells[3]
        remark = cells[4] if len(cells) > 4 else ""
        if not re.fullmatch(r"\d+", seq):
            continue
        repaired = repair_excel_cas(cas.replace("－", "-"))
        cas_list = [repaired] if repaired else []
        if not cas_list:
            for c in CAS_RE.findall(cas.replace("－", "-")):
                nc = normalize_cas(c) or repair_excel_cas(c)
                if nc:
                    cas_list.append(nc)
        aliases = [p.strip() for p in re.split(r"[;；、,/]", alias) if p.strip()]
        is_toxic = "剧毒" in remark
        whp.append(
            {
                "listCode": "WHP",
                "seq": int(seq),
                "nameZh": name,
                "nameAliases": aliases,
                "casRaw": cas,
                "casNormalized": cas_list[0] if len(cas_list) == 1 else "",
                "casAll": cas_list,
                "category": "",
                "hazardClass": "",
                "controlLevel": "",
                "remark": remark,
                "source": "危险化学品目录（2015版）；chemtools 镜像（已修复 Excel 日期化 CAS）",
                "version": "2015+补充备注",
                "extra": {"seq": int(seq), "isHighlyToxicRemark": is_toxic},
            }
        )
    whp.append(
        {
            "listCode": "WHP",
            "seq": 99901,
            "nameZh": "柴油",
            "nameAliases": [],
            "casRaw": "68334-30-5",
            "casNormalized": "68334-30-5",
            "casAll": ["68334-30-5"],
            "category": "",
            "hazardClass": "易燃液体，类别3",
            "controlLevel": "",
            "remark": "2022补充",
            "source": "应急厅函〔2022〕300号",
            "version": "2015+2022柴油补充",
            "extra": {"supplement": True},
        }
    )
    return whp


def main() -> None:
    if not (RAW / "whp2015.html").exists():
        raise SystemExit("Missing data/chem-lists/raw/whp2015.html — download mirror first")
    whp = rebuild_whp()
    judu = [
        {
            **e,
            "listCode": "JUDU",
            "source": "危险化学品目录（2015版）备注「剧毒」",
            "version": "2015-剧毒备注",
        }
        for e in whp
        if e.get("extra", {}).get("isHighlyToxicRemark")
    ]
    whp_x, judu_x = expand(whp), expand(judu)
    (OUT / "whp.json").write_text(json.dumps(whp_x, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (OUT / "judu.json").write_text(json.dumps(judu_x, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # Refresh IECSC subset from existing JSON lists
    iecsc_map: dict[str, dict] = {}
    for fn in ["whp.json", "yzd.json", "yzb.json", "judu.json", "teguan.json", "iecsc-subset.json"]:
        path = OUT / fn
        if not path.exists():
            continue
        for e in json.loads(path.read_text()):
            nc = normalize_cas(e.get("casNormalized") or "")
            if not nc:
                continue
            if nc not in iecsc_map:
                iecsc_map[nc] = {
                    "listCode": "IECSC",
                    "seq": 0,
                    "nameZh": e.get("nameZh") or nc,
                    "nameAliases": list(e.get("nameAliases") or []),
                    "casRaw": e.get("casRaw") or nc,
                    "casNormalized": nc,
                    "casAll": [nc],
                    "category": "公开名录子集",
                    "hazardClass": "",
                    "controlLevel": "",
                    "remark": "IECSC子集；非完整名录",
                    "source": "IECSC 公开部分子集（由已导入目录汇集）",
                    "version": "subset-2026-09",
                    "extra": {"coverageComplete": False},
                }
    iecsc_x = expand(list(iecsc_map.values()))
    (OUT / "iecsc-subset.json").write_text(
        json.dumps(iecsc_x, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    print(f"WHP={len(whp_x)} JUDU={len(judu_x)} IECSC={len(iecsc_x)}")


if __name__ == "__main__":
    main()
