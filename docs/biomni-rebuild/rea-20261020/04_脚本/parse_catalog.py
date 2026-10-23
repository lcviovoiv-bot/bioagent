# -*- coding: utf-8 -*-
"""parse_catalog.py —— 解析 /v2/pipelines/catalog，输出完整流水线目录（含 DAG 拓扑）"""
import json, io

d = json.load(io.open('D:/Bioserver/_rea_web/api-pull-json/v2_pipelines_catalog.json', encoding='utf-8'))
ps = d['pipelines']
O = io.open('D:/Bioserver/_rea_web/pipeline_catalog_full.txt', 'w', encoding='utf-8')
def w(s=''):
    O.write(s + '\n'); print(s)

w('Biomni 策展流水线目录  (GET /v2/pipelines/catalog)')
w('共 %d 条' % len(ps))
w('=' * 78)
w('')
w('| # | 流水线 | 版本 | 必需输入 | 产出 | DAG节点 | DAG边 |')
w('|---|--------|------|----------|------|---------|-------|')
for i, p in enumerate(ps, 1):
    dag = p.get('dag') or {}
    w('| %d | `%s` | %s | %d | %d | %d | %d |' % (
        i, p.get('name'), p.get('revision'),
        len(p.get('required_inputs', [])), len(p.get('generated_outputs', [])),
        len(dag.get('nodes', [])), len(dag.get('edges', []))))
w('')

for p in ps:
    w('-' * 78)
    w('## %s  (%s)' % (p.get('name'), p.get('revision')))
    w('  url        : %s' % p.get('pipeline_url'))
    w('  docs       : %s' % p.get('documentation_url'))
    w('  description: %s' % p.get('description'))
    w('  required_inputs :')
    for x in p.get('required_inputs', []):
        w('      - %s' % x)
    w('  generated_outputs:')
    for x in p.get('generated_outputs', []):
        w('      - %s' % x)
    dag = p.get('dag')
    if dag:
        nodes = dag.get('nodes', [])
        edges = dag.get('edges', [])
        w('  DAG  (%d nodes / %d edges):' % (len(nodes), len(edges)))
        for n in nodes:
            w('      [%s] %s' % (n.get('name'), n.get('label')))
        w('  DAG 边 (from -> to):')
        for e in edges:
            w('      %s -> %s' % (e[0], e[1]))
        # 计算入度/出度，标出起点与终点
        ins = {}
        outs = {}
        for a, b in edges:
            outs[a] = outs.get(a, 0) + 1
            ins[b] = ins.get(b, 0) + 1
        roots = [n['name'] for n in nodes if ins.get(n['name'], 0) == 0]
        leaves = [n['name'] for n in nodes if outs.get(n['name'], 0) == 0]
        w('  起点(入度0): %s' % ', '.join(roots))
        w('  终点(出度0): %s' % ', '.join(leaves))
    w('')

O.close()
print('\nWROTE pipeline_catalog_full.txt')
