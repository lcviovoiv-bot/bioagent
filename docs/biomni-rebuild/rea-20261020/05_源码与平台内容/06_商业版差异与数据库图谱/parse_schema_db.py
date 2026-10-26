#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""批量解析 33 个 schema_db/*.pkl，还原平台数据库接入图谱"""
import pickle, os, json, glob

BASE = r"C:/Users/DELL/Desktop/Biomni_REA逆向抓证_20261020/05_源码与平台内容/01_开源Biomni源码/Biomni-main/biomni/tool/schema_db"

results = []
for p in sorted(glob.glob(os.path.join(BASE, '*.pkl'))):
    name = os.path.basename(p).replace('.pkl', '')
    try:
        with open(p, 'rb') as f:
            d = pickle.load(f)
        if isinstance(d, dict):
            base_url = d.get('base_url', '')
            web_url = d.get('web_url', '')
            version = d.get('version', '')
            categories = d.get('categories', [])
            qf = d.get('query_fields', [])
            rf = d.get('return_fields', [])
            results.append({
                'name': name,
                'base_url': base_url,
                'web_url': web_url,
                'version': version,
                'categories': categories if isinstance(categories, list) else [categories],
                'query_fields_count': len(qf) if isinstance(qf, (list, dict)) else 0,
                'return_fields_count': len(rf) if isinstance(rf, (list, dict)) else 0,
            })
        else:
            results.append({'name': name, 'type': type(d).__name__, 'note': '非 dict 结构'})
    except Exception as e:
        results.append({'name': name, 'error': str(e)})

# 打印图谱
print(f"共解析 {len(results)} 个数据库\n")
print(f"{'数据库':<18} {'版本':<12} {'查询字段':<8} {'返回字段':<8} 类别/说明")
print("-"*90)
for r in results:
    if 'error' in r:
        print(f"{r['name']:<18} ERROR: {r['error']}")
        continue
    if 'type' in r:
        print(f"{r['name']:<18} [{r['type']}] {r.get('note','')}")
        continue
    cats = r['categories']
    if cats and isinstance(cats[0], dict):
        cats = [c.get('name', c.get('category', str(c))) if isinstance(c, dict) else c for c in cats]
    cats = ', '.join(str(c) for c in cats[:4]) if cats else '-'
    print(f"{r['name']:<18} {str(r['version']):<12} {r['query_fields_count']:<8} {r['return_fields_count']:<8} {cats[:40]}")

# 导出 JSON
out = r"D:/Bioserver/_rea_web/schema_db_graph.json"
json.dump(results, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
print(f"\n已导出 {out}")
