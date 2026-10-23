#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""对比 env_desc.py（学术版）与 env_desc_cm.py（商业版）的差异"""
import re, ast, json, os

BASE = r"C:/Users/DELL/Desktop/Biomni_REA逆向抓证_20261020/05_源码与平台内容/01_开源Biomni源码/Biomni-main/biomni"

def extract_dict(path, dict_name):
    src = open(path, encoding='utf-8').read()
    # 用 AST 解析顶层赋值
    tree = ast.parse(src)
    result = {}
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for t in node.targets:
                if isinstance(t, ast.Name) and t.id == dict_name:
                    val = ast.literal_eval(node.value)
                    return val
    return result

acad_dl = extract_dict(os.path.join(BASE, 'env_desc.py'), 'data_lake_dict')
cm_dl = extract_dict(os.path.join(BASE, 'env_desc_cm.py'), 'data_lake_dict')
acad_lib = extract_dict(os.path.join(BASE, 'env_desc.py'), 'library_content_dict')
cm_lib = extract_dict(os.path.join(BASE, 'env_desc_cm.py'), 'library_content_dict')

print("="*60)
print("【数据湖 data_lake_dict 对比】")
print(f"学术版 {len(acad_dl)} 项  vs  商业版 {len(cm_dl)} 项")
only_acad = set(acad_dl) - set(cm_dl)
only_cm = set(cm_dl) - set(acad_dl)
print(f"\n仅学术版有（商业版删除，{len(only_acad)} 项）：")
for k in sorted(only_acad):
    print(f"  - {k}")
print(f"\n仅商业版有（商业版新增，{len(only_cm)} 项）：")
for k in sorted(only_cm):
    print(f"  + {k}")

print()
print("="*60)
print("【软件库 library_content_dict 对比】")
print(f"学术版 {len(acad_lib)} 项  vs  商业版 {len(cm_lib)} 项")
only_acad_lib = set(acad_lib) - set(cm_lib)
only_cm_lib = set(cm_lib) - set(acad_lib)
print(f"\n仅学术版有（商业版删除，{len(only_acad_lib)} 项）：")
for k in sorted(only_acad_lib):
    print(f"  - {k}")
print(f"\n仅商业版有（商业版新增，{len(only_cm_lib)} 项）：")
for k in sorted(only_cm_lib):
    print(f"  + {k}")

# 导出 JSON
out = {
    "data_lake": {"academic": len(acad_dl), "commercial": len(cm_dl),
                  "only_academic": sorted(only_acad), "only_commercial": sorted(only_cm)},
    "library": {"academic": len(acad_lib), "commercial": len(cm_lib),
                "only_academic": sorted(only_acad_lib), "only_commercial": sorted(only_cm_lib)},
}
outpath = r"D:/Bioserver/_rea_web/commercial_mode_diff.json"
json.dump(out, open(outpath, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
print(f"\n已导出 {outpath}")
