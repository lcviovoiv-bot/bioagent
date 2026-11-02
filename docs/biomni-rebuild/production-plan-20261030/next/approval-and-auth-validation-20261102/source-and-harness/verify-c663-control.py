#!/usr/bin/env python3
import hashlib, json, pathlib, sys
manifest_path, root_path, source_path = map(pathlib.Path, sys.argv[1:])
root=manifest_path.parent; source=source_path
m=json.loads(manifest_path.read_text(encoding='utf-8'))
assert m['kind']=='materialized-control-tree-from-git-blobs'
assert m['commit_claim']=='c663eb4b8d2eb05f051000fe9273439ba8857c8b'
assert m['commit_claim_is_checkout'] is False
assert m['base_commit']=='dcb3d65949c0f382ced0c4782e251076d39a4155'
assert m['auth_service_publication_head']=='01610de38c5edb0a995da960a9799696c54d1964'
assert m['auth_ci_publication_parent']==m['auth_service_publication_head']
assert m['auth_ci_publication_head']==m['commit_claim']

def sha256_path(path): return hashlib.sha256(path.read_bytes()).hexdigest()
pub_path=root/'publication-01610de.json'; auth_path=root/'publication-c663eb4b.json'
if sha256_path(pub_path)!=m['publication_sha256']: raise SystemExit('publication SHA256 mismatch')
if sha256_path(auth_path)!=m['auth_ci_publication_sha256']: raise SystemExit('auth publication SHA256 mismatch')
pub=json.loads(pub_path.read_text(encoding='utf-8')); auth=json.loads(auth_path.read_text(encoding='utf-8'))
if pub['base']!=m['base_commit'] or pub['head']!=m['auth_service_publication_head']: raise SystemExit('publication chain base/head mismatch')
if auth['head']!=m['auth_ci_publication_head'] or auth['parent']!=m['auth_ci_publication_parent']: raise SystemExit('auth-ci publication chain mismatch')
auth_control=[x['path'] for x in auth['files'] if x['path'].startswith('control/')]
if auth_control or m['control_changes_in_auth_ci_publication']!=[]: raise SystemExit(f'auth-ci publication changes control: {auth_control}')

def tree_sha(entries):
    root={}
    for rel,e in entries.items():
        node=root; parts=rel.split('/')
        for part in parts[:-1]: node=node.setdefault(part,{})
        node[parts[-1]]={'file':e}
    def digest(node):
        items=[]
        for name,child in node.items():
            bname=name.encode('utf-8')
            if 'file' in child:
                e=child['file']; mode=e['mode']; blob=e.get('blob_sha',e.get('sha'))
                rec=mode.encode()+b' '+bname+b'\0'+bytes.fromhex(blob); key=bname
            else:
                rec=b'40000 '+bname+b'\0'+bytes.fromhex(digest(child)); key=bname+b'/'
            items.append((key,rec))
        body=b''.join(rec for _,rec in sorted(items,key=lambda x:x[0]))
        return hashlib.sha1(b'tree '+str(len(body)).encode()+b'\0'+body).hexdigest()
    return digest(root)
def strip_control(entries): return {(p[len('control/'):] if p.startswith('control/') else p):e for p,e in entries.items()}
base={e['path']:{'mode':e['mode'],'blob_sha':e['blob_sha']} for e in m['base_control_files']}
if tree_sha(strip_control(base))!=m['base_control_tree_sha']: raise SystemExit('base control tree SHA mismatch')
overrides={e['path']:{'mode':e['mode'],'blob_sha':e['sha']} for e in pub['files'] if e['path'].startswith('control/') and e['type']=='blob'}
recorded_overrides={e['path']:{'mode':e['mode'],'blob_sha':e['blob_sha']} for e in m['publication_control_overrides']}
if overrides!=recorded_overrides: raise SystemExit('publication control overrides mismatch')
expected=dict(base); expected.update(overrides)
final={e['path']:{'mode':e['mode'],'blob_sha':e['blob_sha'],'size':e['size']} for e in m['files']}
if set(expected)!=set(final): raise SystemExit('final tree path set does not equal base plus publication overlay')
for path,e in expected.items():
    f=final[path]
    if (e['mode'],e['blob_sha'])!=(f['mode'],f['blob_sha']): raise SystemExit(f'final overlay mismatch: {path}')
if tree_sha(strip_control(final))!=m['materialized_control_tree_sha']: raise SystemExit('materialized control tree SHA mismatch')
actual={'control/'+p.relative_to(source/'control').as_posix() for p in (source/'control').rglob('*') if p.is_file()}
if actual!=set(final): raise SystemExit(f'extra/missing source paths: extra={sorted(actual-set(final))} missing={sorted(set(final)-actual)}')
bad=[]
for rel,e in final.items():
    p=source/rel; data=p.read_bytes(); got=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
    if got!=e['blob_sha'] or len(data)!=e['size']: bad.append((rel,e['blob_sha'],got,len(data),e['size']))
    if e['mode']=='100755': p.chmod(0o755)
if bad: raise SystemExit('Git blob SHA mismatch: '+repr(bad))
print(f"VERIFIED_COMMIT_CLAIM={m['commit_claim']} IS_CHECKOUT=no BASE_FILES={len(base)} OVERLAYS={len(overrides)} FINAL_FILES={len(final)} ACTUAL_FILES={len(actual)} BLOB_MISMATCHES=0 EXTRA=0 MISSING=0 BASE_TREE={m['base_control_tree_sha']} FINAL_TREE={m['materialized_control_tree_sha']}")