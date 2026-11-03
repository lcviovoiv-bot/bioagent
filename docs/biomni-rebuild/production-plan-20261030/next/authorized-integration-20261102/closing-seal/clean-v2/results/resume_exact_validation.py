import json, os, subprocess, time
from pathlib import Path
root=Path(r'D:\BioAgent-closing-seal-clean-v2-20261102')
evidence=Path(r'E:\ResDomain\outputs\a1-closing-seal-clean-v2-20261102\results')
tmp=evidence/'tmp'; tmp.mkdir(parents=True,exist_ok=True)
node=Path(r'C:\Program Files\nodejs\node.exe')
python=Path(r'E:\workbuddy\biogenius\_runner-work\_tool\Python\3.12.10\x64\python.exe')
env={'PATH':r'C:\Program Files\nodejs;C:\Windows\System32','SystemRoot':r'C:\Windows','WINDIR':r'C:\Windows','COMSPEC':r'C:\Windows\System32\cmd.exe','PATHEXT':'.COM;.EXE;.BAT;.CMD','TEMP':str(tmp),'TMP':str(tmp),'NODE_ENV':'test','BIOGENIUS_TEST_MODE':'1','BIOGENIUS_CONTROL_PROXY':'0','BIOGENIUS_CONTROL_SERVICE_TOKEN':'','BIOGENIUS_ALLOW_STUB_PRODUCTION':'1','TEST_ARTIFACT_ROOT':'','BIOAGENT_PRISMA_CLIENT_PATH':str(root/'node_modules'/'@prisma'/'client'),'DATABASE_URL':'file:./.test-clean-seal-unused.db'}
files=['tests/a1-approved-content.test.ts','tests/a1-execution-grant-store.test.ts','tests/a1-closing-seal.test.ts','tests/a1-grant-authority-routes.test.ts','tests/a1-execution-monitor.test.ts','tests/a1-ack-lifecycle.test.ts','tests/a1-runtime-safe-integers.test.ts','tests/a1-dispatch-authority.test.ts','tests/a1-dispatch-envelope.test.ts','tests/a1-dispatch-worker.test.ts','tests/a1-execution-outcome-receipt.test.ts','tests/a1-execution-ticket.test.ts','tests/a1-approved-content-resolver.test.ts','tests/a1-execution-policy-snapshot.test.ts','tests/agent-runtime.test.ts']
commands=[('grant-tests-resume',[str(node),'node_modules/tsx/dist/cli.mjs','--import','./scripts/test-env.ts','--test','--test-concurrency=1',*files]),('approved-content-vector-resume',[str(python),'tests/check-approved-content-vector.py'])]
summary={'nodeVersion':subprocess.run([str(node),'--version'],capture_output=True,text=True,check=True).stdout.strip(),'pythonVersion':subprocess.run([str(python),'--version'],capture_output=True,text=True,check=True).stdout.strip(),'cwd':str(root),'providerCredentials':'not inherited (allowlist environment)','database':'local SQLite file only','prismaClient':'reused existing node_modules/@prisma/client; no generate','commands':[]}
for name,argv in commands:
    path=evidence/(name+'.log'); started=time.time()
    try:
        with path.open('wb') as log:
            p=subprocess.run(argv,cwd=root,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=1200,check=False)
        rc=p.returncode; err=None
    except subprocess.TimeoutExpired:
        rc=124; err='timeout after 1200 seconds'
    result={'name':name,'argv':argv,'exitCode':rc,'elapsedSeconds':round(time.time()-started,2),'log':path.name,'error':err}
    summary['commands'].append(result)
    (evidence/(name+'.status.json')).write_text(json.dumps(summary,indent=2),encoding='utf-8')
    print(json.dumps(result,ensure_ascii=False),flush=True)
print(json.dumps({'status':[(x['name'],x['exitCode']) for x in summary['commands']]},ensure_ascii=False),flush=True)
