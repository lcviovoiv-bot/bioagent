#!/bin/bash
#SBATCH --job-name=a1-pinned-tls-diagnostic
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --mem=256M
#SBATCH --time=00:02:00
#SBATCH --output=a1-pinned-tls-%j.log
umask 077
"$HOME/biomni-e1/mamba-root/envs/biomni_e1/bin/python" -B - <<'PY'
import socket,ssl,json
host='broker-preprod.bioagent.cloud'
# Address observed with Resolve-DnsName on the VPN-connected controller.
# Diagnostic only: keep hostname certificate verification; no hosts/DNS changes.
try:
 with socket.create_connection(('1.117.65.211',443),timeout=8) as tcp:
  print(json.dumps({'tcp443':True}))
  with ssl.create_default_context().wrap_socket(tcp,server_hostname=host) as tls:
   print(json.dumps({'tlsHostnameVerified':True}))
   tls.sendall(('GET /healthz HTTP/1.1\r\nHost: '+host+'\r\nConnection: close\r\n\r\n').encode())
   status=tls.recv(128).split(b'\r\n',1)[0].decode('ascii','replace')
   print(json.dumps({'healthStatusLine':status}))
except Exception as error:
 print(json.dumps({'passed':False,'errorType':type(error).__name__,'errno':getattr(error,'errno',None),'verifyCode':getattr(error,'verify_code',None)}))
 raise SystemExit(2)
PY
