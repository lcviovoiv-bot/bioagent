import json,pathlib
p=pathlib.Path('D:/Bioserver/_tmp/biomni-audit-20261105/tool-execution-workitems.json');d=json.loads(p.read_text(encoding='utf8'))
for x in d['items']:
 if x['tool']=='quantify_cell_cycle_phases_from_microscopy':
  x.update(adjudicatedGap='CPU/skimage可移植；规则简化，科学适用性需独立验证。历史GPU/图像模型强依赖判断已被源码订正。',historicalGapStatus='superseded',verifiedCurrentBehavior='上游cell_biology.py:1-159使用numpy/pandas/skimage Gaussian→Otsu→形态学→规则分类；无GPU/训练权重调用。',reviewEvidence='独立advisor全文核读固定SHA函数；本轮未运行科研实验。')
p.write_text(json.dumps(d,ensure_ascii=False,indent=2),encoding='utf8')
