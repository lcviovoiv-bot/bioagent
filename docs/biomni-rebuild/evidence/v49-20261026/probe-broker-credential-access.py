"""Open-only permission probe; deliberately never reads credential contents."""
from pathlib import Path
import json
import os

path = Path('/run/credentials/biogenius-model-acceptance-v49.service/provider.json')
try:
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
except PermissionError:
    print(json.dumps({'uid': os.geteuid(), 'credentialReadable': False, 'contentsRead': False}))
else:
    os.close(fd)
    print(json.dumps({'uid': os.geteuid(), 'credentialReadable': True, 'contentsRead': False}))
