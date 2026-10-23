#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
diff_update.py —— Biomni 站点增量对比工具
============================================
用途: 逆向抓证完成后, 站点更新了, 想知道"哪里更新了"。

思路: 把每一轮抓证结果当"快照(snapshot)", 新旧两份快照做 diff,
      输出一份"更新报告", 告诉你:
        1. 前端资源清单: 哪些 JS/CSS 文件的 hash 变了(=被替换) / 新增 / 删除
        2. API 响应: 哪些接口的字段集合(schema)变了, 新增/删除/类型变化的字段
        3. 目录型接口(如 capabilities): 新增/删除的能力项

用法:
    # 1) 准备基线快照目录(第一次跑, 把现有抓证结果归档进去)
    python diff_update.py --snapshot baseline

    # 2) 站点更新后, 重抓一遍, 得到新快照
    python diff_update.py --snapshot 20261021

    # 3) 对比两份快照, 输出更新报告
    python diff_update.py --diff baseline 20261021

    # 也可以一条命令: 抓新快照 + 立刻和 baseline 对比
    python diff_update.py --snapshot now --diff baseline now

快照目录约定:
    snapshot_dir/
        resources.txt        # 前端资源清单 (每行一个 URL)
        api/                 # API 响应 JSON (文件名 = 接口路径规范化)
        index.html           # (可选) 首页 HTML
"""

import argparse
import json
import os
import re
import sys
from collections import defaultdict

# ---------------------------------------------------------------------------
# 通用工具
# ---------------------------------------------------------------------------

def norm_ep(path):
    """接口路径 -> 合法文件名"""
    return re.sub(r'[^A-Za-z0-9]+', '_', path).strip('_')


def flatten_schema(obj, prefix='', out=None):
    """
    把一个 JSON 对象拍平成 "路径 -> 类型" 的字段集合。
    这是做 schema diff 的关键: 忽略具体值, 只看结构。
    """
    if out is None:
        out = {}
    if isinstance(obj, dict):
        for k, v in obj.items():
            p = f"{prefix}.{k}" if prefix else k
            out[p] = type(v).__name__
            flatten_schema(v, p, out)
    elif isinstance(obj, list):
        out[prefix + '[]'] = 'list'
        if obj:
            flatten_schema(obj[0], prefix + '[]', out)
    else:
        out[prefix] = type(obj).__name__
    return out


def load_json(path):
    with open(path, 'r', encoding='utf-8') as f:
        return json.load(f)


# ---------------------------------------------------------------------------
# 维度 1: 前端资源清单 diff
# ---------------------------------------------------------------------------

def extract_resources(html_text):
    """从 HTML 里提取所有 JS/CSS 资源 URL 和它们的 hash。"""
    urls = set()
    # <script src="..."> 和 <link href="...">
    for m in re.finditer(r'(?:src|href)=["\']([^"\']+\.(?:js|css)(?:\?[^"\']*)?)["\']', html_text):
        urls.add(m.group(1))
    return urls


def diff_resources(old_set, new_set):
    added = new_set - old_set
    removed = old_set - new_set
    # 同名文件但 hash 不同 => "已更新"
    def name(u):
        u = u.split('?')[0]
        return os.path.basename(u)
    def stem(u):
        # 1059-c5e4798949d3371f.js -> 1059 ; 保留 hash 用于比较
        return u.split('?')[0]

    old_by_stem = {stem(u): u for u in old_set}
    new_by_stem = {stem(u): u for u in new_set}

    changed = []
    # 找"文件名相同但内容 hash 变化"的: 比较去掉 hash 后的前缀
    def bare(u):
        b = os.path.basename(u.split('?')[0])
        # 形如 1059-c5e4798949d3371f.js -> (1059, c5e4798949d3371f)
        m = re.match(r'^(.*?)[.-]([a-f0-9]{8,})\.(js|css)$', b)
        if m:
            return (m.group(1), m.group(3)), m.group(2)
        return (b, ''), ''

    old_bare = {}
    new_bare = {}
    for u in old_set:
        (key, ext), h = bare(u)
        old_bare.setdefault(key, []).append((h, u))
    for u in new_set:
        (key, ext), h = bare(u)
        new_bare.setdefault(key, []).append((h, u))

    for key in set(old_bare) & set(new_bare):
        oh = sorted(old_bare[key])
        nh = sorted(new_bare[key])
        if oh != nh:
            changed.append((key, oh, nh))

    return {
        'added': sorted(added),
        'removed': sorted(removed),
        'changed': changed,
    }


# ---------------------------------------------------------------------------
# 维度 2: API schema diff
# ---------------------------------------------------------------------------

def diff_api_schemas(old_dir, new_dir):
    """对比两个 api 目录下同名 JSON 的字段结构。"""
    report = {}
    old_files = {f: os.path.join(old_dir, f) for f in os.listdir(old_dir) if f.endswith('.json')}
    new_files = {f: os.path.join(new_dir, f) for f in os.listdir(new_dir) if f.endswith('.json')}

    for fname in sorted(set(old_files) | set(new_files)):
        if fname not in old_files:
            report[fname] = {'status': 'NEW_ENDPOINT'}
            continue
        if fname not in new_files:
            report[fname] = {'status': 'REMOVED_ENDPOINT'}
            continue
        try:
            old = flatten_schema(load_json(old_files[fname]))
            new = flatten_schema(load_json(new_files[fname]))
        except Exception as e:
            report[fname] = {'status': 'PARSE_ERR', 'err': str(e)}
            continue
        added_fields = {k: new[k] for k in new if k not in old}
        removed_fields = {k: old[k] for k in old if k not in new}
        type_changed = {k: (old[k], new[k]) for k in old if k in new and old[k] != new[k]}
        if added_fields or removed_fields or type_changed:
            report[fname] = {
                'status': 'CHANGED',
                'added': added_fields,
                'removed': removed_fields,
                'type_changed': type_changed,
            }
    return report


# ---------------------------------------------------------------------------
# 维度 3: 目录型接口 diff (capabilities / skills / pipelines 等)
# ---------------------------------------------------------------------------

def diff_catalog(old_path, new_path, id_key='name'):
    """对目录型数组接口做条目级 diff, 返回新增/删除/变化的条目 id。"""
    try:
        old = load_json(old_path)
        new = load_json(new_path)
    except Exception:
        return None

    def to_list(x):
        # 兼容 {"data": [...]} 或 [...] 或 {"items": [...]}
        if isinstance(x, list):
            return x
        for k in ('data', 'items', 'results', 'pipelines', 'skills', 'capabilities'):
            if isinstance(x, dict) and isinstance(x.get(k), list):
                return x[k]
        return []

    ol = to_list(old)
    nl = to_list(new)
    oid = {}
    nid = {}
    for it in ol:
        if isinstance(it, dict) and id_key in it:
            oid[it[id_key]] = it
    for it in nl:
        if isinstance(it, dict) and id_key in it:
            nid[it[id_key]] = it

    added = [k for k in nid if k not in oid]
    removed = [k for k in oid if k not in nid]
    changed = []
    for k in set(oid) & set(nid):
        if json.dumps(oid[k], sort_keys=True) != json.dumps(nid[k], sort_keys=True):
            changed.append(k)
    return {'added': added, 'removed': removed, 'changed': changed}


# ---------------------------------------------------------------------------
# 快照管理
# ---------------------------------------------------------------------------

def make_snapshot(name):
    """创建快照目录骨架。"""
    d = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'snapshots', name)
    os.makedirs(os.path.join(d, 'api'), exist_ok=True)
    print(f"快照目录已就绪: {d}")
    print("请把抓证结果按约定放入:")
    print(f"  {d}/resources.txt   <- 前端资源 URL 清单 (每行一个)")
    print(f"  {d}/api/*.json      <- API 响应 JSON")
    print(f"  {d}/index.html      <- (可选) 首页 HTML")
    return d


def collect_snapshot(name, api_json_dir=None, html_path=None, resources_file=None):
    """把现有抓证材料归入快照目录。"""
    d = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'snapshots', name)
    os.makedirs(os.path.join(d, 'api'), exist_ok=True)

    # 1) 拷贝 API JSON
    if api_json_dir and os.path.isdir(api_json_dir):
        import shutil
        n = 0
        for f in os.listdir(api_json_dir):
            if f.endswith('.json'):
                shutil.copy2(os.path.join(api_json_dir, f), os.path.join(d, 'api', f))
                n += 1
        print(f"  已归档 {n} 个 API JSON -> {d}/api/")

    # 2) 从 HTML 提取资源清单
    if html_path and os.path.isfile(html_path):
        with open(html_path, 'r', encoding='utf-8', errors='ignore') as f:
            html = f.read()
        urls = extract_resources(html)
        with open(os.path.join(d, 'resources.txt'), 'w', encoding='utf-8') as f:
            f.write('\n'.join(sorted(urls)))
        print(f"  已提取 {len(urls)} 个资源 URL -> {d}/resources.txt")

    # 3) 直接用现成资源清单
    if resources_file and os.path.isfile(resources_file):
        import shutil
        shutil.copy2(resources_file, os.path.join(d, 'resources.txt'))
        print(f"  已归档资源清单 -> {d}/resources.txt")
    return d


# ---------------------------------------------------------------------------
# 报告输出
# ---------------------------------------------------------------------------

def render_report(res_report, api_report, catalog_report):
    lines = []
    lines.append("=" * 70)
    lines.append("Biomni 站点增量更新报告")
    lines.append("=" * 70)

    # 资源清单
    lines.append("\n## 1. 前端资源清单变化")
    lines.append("  (hash 变化 = 该 JS/CSS 被重新构建/替换)")
    if not res_report['added'] and not res_report['removed'] and not res_report['changed']:
        lines.append("  无变化")
    else:
        lines.append(f"  新增 {len(res_report['added'])} 个, 删除 {len(res_report['removed'])} 个, 更新 {len(res_report['changed'])} 个")
        for key, oh, nh in res_report['changed']:
            lines.append(f"  [更新] {key}: hash {oh[0][0] if oh else '?'} -> {nh[0][0] if nh else '?'}")
        for u in res_report['added'][:20]:
            lines.append(f"  [新增] {u}")
        for u in res_report['removed'][:20]:
            lines.append(f"  [删除] {u}")

    # API schema
    lines.append("\n## 2. API 接口字段变化")
    changed_eps = [k for k, v in api_report.items() if v.get('status') != 'CHANGED' or v.get('added') or v.get('removed') or v.get('type_changed')]
    if not api_report:
        lines.append("  (未提供 API 目录对比)")
    elif not changed_eps:
        lines.append("  无变化")
    else:
        for k, v in api_report.items():
            st = v.get('status')
            if st == 'NEW_ENDPOINT':
                lines.append(f"  [新接口] {k}")
            elif st == 'REMOVED_ENDPOINT':
                lines.append(f"  [接口消失] {k}")
            elif st == 'CHANGED':
                lines.append(f"  [字段变化] {k}")
                for fld, t in v.get('added', {}).items():
                    lines.append(f"      + {fld} : {t}")
                for fld, t in v.get('removed', {}).items():
                    lines.append(f"      - {fld} : {t}")
                for fld, (ot, nt) in v.get('type_changed', {}).items():
                    lines.append(f"      ~ {fld} : {ot} -> {nt}")
            elif st == 'PARSE_ERR':
                lines.append(f"  [解析错误] {k}: {v.get('err')}")

    # 目录接口
    if catalog_report:
        lines.append("\n## 3. 目录型接口变化 (capabilities/skills/pipelines)")
        for name, r in catalog_report.items():
            if r is None:
                continue
            lines.append(f"  [{name}] 新增 {len(r['added'])} / 删除 {len(r['removed'])} / 修改 {len(r['changed'])}")
            for x in r['added']:
                lines.append(f"      + {x}")
            for x in r['removed']:
                lines.append(f"      - {x}")
            for x in r['changed']:
                lines.append(f"      ~ {x}")

    lines.append("\n" + "=" * 70)
    return '\n'.join(lines)


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser(description='Biomni 站点增量对比工具')
    ap.add_argument('--snapshot', help='创建/归档快照: python diff_update.py --snapshot <name> [--api DIR] [--html FILE] [--resources FILE]')
    ap.add_argument('--api', help='API JSON 目录(配合 --snapshot 归档)')
    ap.add_argument('--html', help='首页 HTML 文件(配合 --snapshot 提取资源清单)')
    ap.add_argument('--resources', help='现成资源清单文件(配合 --snapshot)')
    ap.add_argument('--diff', nargs=2, metavar=('OLD', 'NEW'), help='对比两份快照: --diff baseline 20261021')
    ap.add_argument('--catalog', nargs='+', help='目录型接口文件名列表(如 capabilities pipelines), 用于条目级 diff')
    args = ap.parse_args()

    base = os.path.dirname(os.path.abspath(__file__))
    snap_root = os.path.join(base, 'snapshots')

    if args.snapshot:
        d = make_snapshot(args.snapshot)
        if args.api or args.html or args.resources:
            collect_snapshot(args.snapshot, args.api, args.html, args.resources)
        return

    if args.diff:
        old_name, new_name = args.diff
        old_d = os.path.join(snap_root, old_name)
        new_d = os.path.join(snap_root, new_name)

        # 资源清单 diff
        res_report = {'added': [], 'removed': [], 'changed': []}
        old_res = os.path.join(old_d, 'resources.txt')
        new_res = os.path.join(new_d, 'resources.txt')
        if os.path.isfile(old_res) and os.path.isfile(new_res):
            with open(old_res) as f:
                old_set = set(l.strip() for l in f if l.strip())
            with open(new_res) as f:
                new_set = set(l.strip() for l in f if l.strip())
            res_report = diff_resources(old_set, new_set)

        # API schema diff
        api_report = {}
        old_api = os.path.join(old_d, 'api')
        new_api = os.path.join(new_d, 'api')
        if os.path.isdir(old_api) and os.path.isdir(new_api):
            api_report = diff_api_schemas(old_api, new_api)

        # 目录接口 diff
        catalog_report = {}
        cat_names = args.catalog or ['v2_capabilities', 'v2_pipelines_catalog']
        for cn in cat_names:
            old_p = os.path.join(old_api, cn + '.json')
            new_p = os.path.join(new_api, cn + '.json')
            if os.path.isfile(old_p) and os.path.isfile(new_p):
                idk = 'name'
                if 'capabilities' in cn:
                    idk = 'name'
                r = diff_catalog(old_p, new_p, idk)
                catalog_report[cn] = r

        report = render_report(res_report, api_report, catalog_report)
        print(report)

        # 同时落盘
        out = os.path.join(base, f'diff_{old_name}_vs_{new_name}.txt')
        with open(out, 'w', encoding='utf-8') as f:
            f.write(report)
        print(f"\n报告已保存: {out}")
        return

    ap.print_help()


if __name__ == '__main__':
    main()
