#!/bin/bash
#SBATCH --job-name=a1-gateway-network
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --mem=256M
#SBATCH --time=00:02:00
#SBATCH --output=a1-network-%j.log
umask 077
"$HOME/biomni-e1/mamba-root/envs/biomni_e1/bin/python" -B - <<'PY'
import socket,json,ssl
from urllib.request import build_opener, ProxyHandler, HTTPSHandler
host='broker-preprod.bioagent.cloud'
try:
 socket.getaddrinfo(host,443)
 print(json.dumps({'stage':'dns','passed':True}))
except OSError as error:
 print(json.dumps({'stage':'dns','passed':False,'errorType':type(error).__name__,'errno':error.errno}))
 raise SystemExit(2)
try:
 with build_opener(ProxyHandler({}),HTTPSHandler(context=ssl.create_default_context())).open('https://'+host+'/healthz',timeout=8) as response:
  print(json.dumps({'stage':'https','passed':True,'httpStatus':response.status}))
except Exception as error:
 reason=getattr(error,'reason',error)
 print(json.dumps({'stage':'https','passed':False,'errorType':type(reason).__name__,'errno':getattr(reason,'errno',None)}))
 raise SystemExit(2)
PY
