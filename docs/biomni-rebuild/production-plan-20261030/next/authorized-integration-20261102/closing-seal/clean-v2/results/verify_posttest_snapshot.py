import hashlib, json, os
from pathlib import Path
root=Path(r'D:\BioAgent-closing-seal-clean-v2-20261102')
evidence=Path(r'E:\ResDomain\outputs\a1-closing-seal-clean-v2-20261102\results')
base=json.loads((Path(r'E:\ResDomain\outputs\a1-closing-seal-clean-20261102\results\base-commit-tree-inventory.json')).read_text(encoding='utf-8'))
manifest=json.loads(Path(r'D:\BioAgent-authorized-execution-20261102\a1-closing-seal-checkpoint-v2.json').read_text(encoding='utf-8'))
owned={x['path']:x['sha256'].lower() for x in manifest['files']}
owned['.github/workflows/biomni-integration.yml']='b99c67e7fcf064f59850640d9714aff8f9e6bc9dd41d771b78c669b0b366fc70'
base_paths={x['path'] for x in base}; expected=base_paths|set(owned); errors=[]; verified=0
for item in base:
    p=root/item['path']
    if not p.is_file(): errors.append({'missing':item['path']}); continue
    data=p.read_bytes()
    if item['path'] in owned:
        actual=hashlib.sha256(data).hexdigest(); want=owned[item['path']]
    else:
        actual=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest(); want=item['oid']
    if actual!=want: errors.append({'mismatch':item['path'],'expected':want,'actual':actual})
    else: verified+=1
for path,want in owned.items():
    if path not in base_paths:
        p=root/path
        if not p.is_file(): errors.append({'missingOwned':path}); continue
        actual=hashlib.sha256(p.read_bytes()).hexdigest()
        if actual!=want: errors.append({'mismatchOwned':path,'expected':want,'actual':actual})
        else: verified+=1
actual_paths=set()
for parent,dirs,files in os.walk(root,followlinks=False):
    if Path(parent)==root: dirs[:]=[d for d in dirs if d!='node_modules']
    for name in files: actual_paths.add((Path(parent)/name).relative_to(root).as_posix())
extra=sorted(actual_paths-expected); missing=sorted(expected-actual_paths)
wip=(root/'tests/a1-guardian-projection-cross-language.test.ts').exists()
report={'sourceCommit':'c82eb8b21a94e99a0ca41bbb50808192d89e7caf','tree':'51307bf5f4e442c79cf084815328ff096891834b','baselineTrackedFiles':len(base),'overlayFileCount':len(manifest['files']),'workflowSHA256':owned['.github/workflows/biomni-integration.yml'],'baseAndOwnedHashEntriesVerified':verified,'missing':missing,'extra':extra,'hashErrors':errors,'wipPresent':wip,'gitDirectoryPresent':(root/'.git').exists(),'nodeModulesIsJunction':(root/'node_modules').is_symlink()}
(evidence/'posttest-clean-snapshot-integrity.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
print(json.dumps(report,ensure_ascii=False))
if missing or extra or errors or wip or report['gitDirectoryPresent'] or verified!=len(expected): raise SystemExit(1)

