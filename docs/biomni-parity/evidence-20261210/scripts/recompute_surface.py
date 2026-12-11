#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Deterministic recomputation of the client-surface numbers from raw bundles.

Purpose: the 2026-12-10 round reported 53 static routes / 9 dynamic routes /
89 `/v2` paths / 18 feature flags / 38 model IDs / 55 capability categories.
Those numbers were produced by reading the bundles by hand. This script
recomputes every one of them from `site-source/raw/*.js` with no human
judgement, so the figures can be re-verified byte-for-byte by anyone.

It also records *where* each number lives in the artifact, because that
location is what decides whether a static analyzer can see it at all:

  * the Next.js route table is a **JSON string** assigned to
    `globalThis._sentryRouteManifest` (and mirrored into the RSC payload
    pushed through `self.__next_f.push`). It is data inside a string
    literal, not an object literal with route semantics.
  * `/v2` paths are template literals and concatenations, not arguments to
    `fetch`, so request-oriented extractors do not attribute them.
  * the capability taxonomy is one specific `let x=[{id,label,...}]` array;
    the same `{id,label}` shape is reused by unrelated arrays (storage
    providers, layout toggles, filter chips), so an unanchored match
    over-collects by 12.

Usage:
    python recompute_surface.py [--raw DIR] [--out FILE] [--check]

`--check` compares the recomputation against the committed JSON files and
exits non-zero on any mismatch.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ROOT = os.path.dirname(HERE)
DEFAULT_RAW = os.path.join(DEFAULT_ROOT, "site-source", "raw")
DEFAULT_OUT = os.path.join(DEFAULT_ROOT, "site-source", "recompute.json")

# The manifest is a single-quoted JS string holding JSON.
MANIFEST_RE = re.compile(r"globalThis\._sentryRouteManifest\s*=\s*'((?:[^'\\]|\\.)*)'")
NEXT_VERSION_RE = re.compile(r'globalThis\._sentryNextJsVersion\s*=\s*"([^"]+)"')

# `/v2/...` paths: quoted strings or template literals, optionally with a
# query string. Template segments `${...}` are preserved verbatim.
API_RE = re.compile(r"[\"'`](/v2/[^\"'`\s\\]*)")
QUERY_STRIP = re.compile(r"\?.*$")

# Feature flags are a chain of module-level assignments:
#   let n="is_file_upload_ui_disabled", r="is_public_api_org_enabled", ...
# Anchoring on the first flag name and bounding at the closing brace of the
# enclosing block keeps the match to that one statement.
FLAG_ANCHOR = '"is_file_upload_ui_disabled"'
FLAG_TOKEN_RE = re.compile(r'="([a-z0-9][a-z0-9_-]{2,})"')

# Capability taxonomy: `let a=[{id:"Genomics",label:"Genomics",color:"..."},...]`
CATEGORY_ANCHOR = '{id:"Genomics"'
CATEGORY_RE = re.compile(r'\{id:"([^"]+)",label:"([^"]+)"')

# Model IDs: vendor-prefixed slugs in quoted literals.
MODEL_RE = re.compile(
    r"[\"']((?:claude|gpt|gemini|o[1-9]|llama|mistral|qwen|deepseek)[a-z0-9.\-]*)[\"']"
)


def read_all(raw_dir: str) -> dict[str, str]:
    out = {}
    for name in sorted(os.listdir(raw_dir)):
        if not name.endswith(".js"):
            continue
        with open(os.path.join(raw_dir, name), "r", encoding="utf-8", errors="replace") as fh:
            out[name] = fh.read()
    return out


def extract_manifest(sources: dict[str, str]) -> tuple[dict, list[str]]:
    """Pull the embedded Next.js route manifest out of the bundle.

    The manifest appears more than once: the `main-app` chunk carries it in
    the RSC payload, and the page chunk repeats it. Returns the first copy
    plus every file that carries an identical copy.
    """
    manifest: dict = {}
    carriers: list[str] = []
    for name, text in sources.items():
        m = MANIFEST_RE.search(text)
        if not m:
            continue
        raw = m.group(1).replace("\\'", "'").replace('\\"', '"')
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            continue
        if not manifest:
            manifest = parsed
        if parsed == manifest:
            carriers.append(name)
    return manifest, carriers


def extract_api_paths(sources: dict[str, str]) -> tuple[list[str], dict[str, list[str]]]:
    found: dict[str, set[str]] = {}
    for name, text in sources.items():
        for m in API_RE.finditer(text):
            path = QUERY_STRIP.sub("", m.group(1)).rstrip("\\")
            if not path or path == "/v2/":
                continue
            found.setdefault(path, set()).add(name)
    paths = sorted(found)
    origin = {p: sorted(v) for p, v in sorted(found.items())}
    return paths, origin


def extract_flags(sources: dict[str, str]) -> list[str]:
    for text in sources.values():
        anchor = text.find(FLAG_ANCHOR)
        if anchor < 0:
            continue
        start = text.rfind("let ", 0, anchor)
        end = text.find("}", anchor)
        chunk = text[start:end] if start >= 0 and end > anchor else text[anchor : anchor + 2000]
        return sorted(set(FLAG_TOKEN_RE.findall(chunk)))
    return []


def extract_models(sources: dict[str, str]) -> list[str]:
    models: set[str] = set()
    for text in sources.values():
        for m in MODEL_RE.finditer(text):
            v = m.group(1)
            if len(v) > 6 and not v.endswith("-"):
                models.add(v)
    return sorted(models)


def extract_categories(sources: dict[str, str]) -> list[dict]:
    """Capability taxonomy only — anchored to the array that starts at Genomics."""
    for text in sources.values():
        anchor = text.find(CATEGORY_ANCHOR)
        if anchor < 0:
            continue
        start = text.rfind("let ", 0, anchor)
        end = text.find("]", anchor)
        chunk = text[start : end + 1] if start >= 0 and end > anchor else text[anchor:]
        pairs = CATEGORY_RE.findall(chunk)
        if pairs:
            return [{"id": k, "label": v} for k, v in pairs]
    return []


def digest_sources(sources: dict[str, str]) -> dict[str, dict]:
    out = {}
    for name, text in sources.items():
        b = text.encode("utf-8", "replace")
        out[name] = {"bytes": len(b), "sha256": hashlib.sha256(b).hexdigest()}
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", default=DEFAULT_RAW)
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()

    sources = read_all(args.raw)
    if not sources:
        print(f"no .js under {args.raw}", file=sys.stderr)
        return 2

    manifest, manifest_sources = extract_manifest(sources)
    static_routes = [r["path"] for r in manifest.get("staticRoutes", [])]
    dynamic_routes = [r["path"] for r in manifest.get("dynamicRoutes", [])]
    isr_routes = [r["path"] for r in manifest.get("isrRoutes", [])]
    api_paths, api_origin = extract_api_paths(sources)
    flags = extract_flags(sources)
    models = extract_models(sources)
    categories = extract_categories(sources)

    # `/admin-login` is a sibling of `/admin/*`, not a member of it.
    admin_static = [p for p in static_routes if p.startswith("/admin/")]

    next_version = None
    for text in sources.values():
        m = NEXT_VERSION_RE.search(text)
        if m:
            next_version = m.group(1)
            break

    result = {
        "generated_by": "scripts/recompute_surface.py",
        "raw_file_count": len(sources),
        "manifest_sources": manifest_sources,
        "manifest_shape": {
            "staticRoutes": len(static_routes),
            "dynamicRoutes": len(dynamic_routes),
            "isrRoutes": len(isr_routes),
            "dynamicRouteFields": sorted(
                {k for r in manifest.get("dynamicRoutes", []) for k in r}
            ),
        },
        "static_routes": static_routes,
        "dynamic_routes": dynamic_routes,
        "isr_routes": isr_routes,
        "admin_static_count": len(admin_static),
        "api_paths": api_paths,
        "api_path_count": len(api_paths),
        "api_path_origin": api_origin,
        "flags": flags,
        "flag_count": len(flags),
        "models": models,
        "model_count": len(models),
        "categories": categories,
        "category_count": len(categories),
        "next_version": next_version,
        "sources": digest_sources(sources),
    }

    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(result, fh, ensure_ascii=False, indent=2, sort_keys=False)
        fh.write("\n")

    print(f"raw files            : {len(sources)}")
    print(f"manifest carriers    : {len(manifest_sources)} -> {manifest_sources}")
    print(f"static routes        : {len(static_routes)}  (/admin/* subset: {len(admin_static)})")
    print(f"dynamic routes       : {len(dynamic_routes)}")
    print(f"isr routes           : {len(isr_routes)}")
    print(f"/v2 api paths        : {len(api_paths)}")
    print(f"feature flags        : {len(flags)}")
    print(f"model ids            : {len(models)}")
    print(f"capability categories: {len(categories)}")
    print(f"next version         : {next_version}")

    if not args.check:
        return 0

    base = DEFAULT_ROOT
    failures: list[str] = []

    def load(rel: str):
        p = os.path.join(base, rel)
        if not os.path.exists(p):
            failures.append(f"missing committed file: {rel}")
            return None
        with open(p, encoding="utf-8") as fh:
            return json.load(fh)

    surface = load("site-source/surface.json")
    if surface:
        if len(surface.get("api_paths", [])) != len(api_paths):
            failures.append(
                f"api_paths: committed {len(surface.get('api_paths', []))} != recomputed {len(api_paths)}"
            )
        if len(surface.get("models", [])) != len(models):
            failures.append(
                f"models: committed {len(surface.get('models', []))} != recomputed {len(models)}"
            )
        if len(surface.get("categories", [])) != len(categories):
            failures.append(
                f"categories: committed {len(surface.get('categories', []))} != recomputed {len(categories)}"
            )

    rf = load("site-source/routes-flags.json")
    if rf:
        if len(rf.get("dynamic", [])) != len(dynamic_routes):
            failures.append(
                f"dynamic routes: committed {len(rf.get('dynamic', []))} != recomputed {len(dynamic_routes)}"
            )
        if len(rf.get("flags", [])) != len(flags):
            failures.append(
                f"flags: committed {len(rf.get('flags', []))} != recomputed {len(flags)}"
            )

    routes = load("site-source/routes.json")
    if routes is not None and len(routes.get("static", [])) != len(static_routes):
        failures.append(
            f"routes.json static: committed {len(routes.get('static', []))} != recomputed {len(static_routes)}"
        )

    print()
    if failures:
        print("CHECK FAILED")
        for f in failures:
            print("  - " + f)
        return 1
    print("CHECK OK: committed JSON matches recomputation")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
