import pathlib, json, hashlib
root = pathlib.Path(__file__).resolve().parent
old = root.parent / 'tianhe-batch2-20261030'
script = (old / 'run-validation.py').read_text(encoding='utf-8')
start = script.index(' ("a1-receipts",')
end = script.index(' ("typescript",', start)
script = script[:start] + ' ("llm-regression", prefix + ["tests/llm-client.test.ts", "tests/agent-model-http.test.ts", "tests/scientific-dialogue.test.ts"], 180),\n' + script[end:]
start = script.index(' ("model-ledger",')
end = script.index('\n]', start)
script = script[:start] + script[end:]
(root / 'run-validation.py').write_text(script, encoding='utf-8', newline='\n')
job = (old / 'job.sh').read_text(encoding='utf-8').replace('00:45:00', '00:20:00').replace('bg-batch2-0ae087a7', 'bg-llm-6cb9d0a1')
job = job.replace('tar -xzf overlay-0ae087a7.tar.gz -C source', 'tar -xzf overlay-0ae087a7.tar.gz -C source\ntar -xzf overlay.tar.gz -C source')
(root / 'job.sh').write_text(job, encoding='utf-8', newline='\n')
manifest = json.loads((old / 'manifest.json').read_text(encoding='utf-8'))
manifest['candidate_commit'] = '6cb9d0a1b342f1b11049bb4d1f0affc8c90fc5e8'
manifest['parent_commit'] = '0ae087a7490d191ef7de3bfb8c30dfd3b1f25ed6'
manifest['patch_paths'] = ['src/lib/agent/llm-client.ts', 'tests/llm-client.test.ts', 'docs/biomni-rebuild/llm-runtime-parameters-20261030.md']
manifest['resource_request']['walltime'] = '00:20:00'
manifest['scope'] = 'mocked LLM HTTP regression and TypeScript; no live inference; not commercial parity'
manifest.pop('transport_correction', None)
manifest['files'] = [x for x in manifest['files'] if x['name'] not in ['job.sh', 'run-validation.py']]
for name in ['overlay.tar.gz', 'run-validation.py', 'job.sh']:
    p = root / name
    manifest['files'].append({'name': name, 'sha256': hashlib.sha256(p.read_bytes()).hexdigest(), 'bytes': p.stat().st_size})
(root / 'manifest.json').write_text(json.dumps(manifest, indent=2)+'\n', encoding='utf-8', newline='\n')
(root / 'SHA256SUMS').write_text(''.join(x['sha256']+'  '+x['name']+'\n' for x in manifest['files']), encoding='utf-8', newline='\n')
