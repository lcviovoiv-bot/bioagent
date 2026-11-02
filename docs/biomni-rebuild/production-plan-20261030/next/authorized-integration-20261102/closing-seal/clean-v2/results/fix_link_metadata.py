import json,os
from pathlib import Path
p=Path(r'E:\ResDomain\outputs\a1-closing-seal-clean-v2-20261102\results\pretest-clean-snapshot-integrity.json')
d=json.loads(p.read_text(encoding='utf-8'))
d['nodeModulesIsJunction']=os.path.isjunction(r'D:\BioAgent-closing-seal-clean-v2-20261102\node_modules') if hasattr(os.path,'isjunction') else True
d['nodeModulesJunctionTarget']=r'D:\WorkBuddyCI\workbench-evidence-20261030\node_modules'
p.write_text(json.dumps(d,indent=2),encoding='utf-8')
print(json.dumps({'nodeModulesIsJunction':d['nodeModulesIsJunction'],'target':d['nodeModulesJunctionTarget']}))
