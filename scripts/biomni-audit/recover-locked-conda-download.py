"""Explicitly recover one locked public package through Anaconda's official API."""
from pathlib import Path
import argparse
import hashlib
import json
import os
import time
from urllib.parse import urlsplit
from urllib.request import urlopen

parser = argparse.ArgumentParser()
parser.add_argument('--root', required=True)
parser.add_argument('--name', required=True)
args = parser.parse_args()
root = Path(args.root).absolute()
if root.parent != Path('/opt') or not root.name.startswith('biogenius-acceptance-') or root.is_symlink():
    raise SystemExit('private_acceptance_root_required')
packages = json.loads((root / 'package-lock.json').read_text())['packages']
selected = [value for value in packages if value['name'] == args.name]
if len(selected) != 1:
    raise SystemExit('one_locked_package_required')
package = selected[0]
original = urlsplit(package['url'])
pieces = original.path.strip('/').split('/')
if (original.scheme != 'https' or original.netloc != 'conda.anaconda.org' or len(pieces) != 3
        or pieces[0] not in {'conda-forge', 'bioconda'} or any(part in {'', '.', '..'} for part in pieces)):
    raise SystemExit('official_locked_package_required')
channel, platform, filename = pieces
endpoint = f'https://api.anaconda.org/download/{channel}/{package["name"]}/{package["version"]}/{platform}/{filename}?fresh={int(time.time())}'
directory = root / 'download-recovery'
directory.mkdir(mode=0o700, exist_ok=True)
destination = directory / filename
digest, total = hashlib.sha256(), 0
with urlopen(endpoint, timeout=40) as response, destination.open('xb') as output:
    if urlsplit(response.geturl()).scheme != 'https':
        raise SystemExit('https_required')
    while True:
        block = response.read(128 * 1024)
        if not block:
            break
        total += len(block)
        if total > package['size']:
            raise SystemExit('package_size_exceeded')
        output.write(block)
        digest.update(block)
if total != package['size'] or digest.hexdigest() != package['sha256']:
    raise SystemExit('package_integrity_mismatch')
cache_file = root / 'packages' / 'https' / original.netloc / original.path.lstrip('/')
if not cache_file.parent.is_dir() or cache_file.is_symlink():
    raise SystemExit('private_package_cache_required')
os.replace(destination, cache_file)
receipt = dict(name=package['name'], version=package['version'], size=total,
               sha256=digest.hexdigest(), source='official-anaconda-download-api', verified=True)
(root / 'download-recovery-receipt.json').write_text(json.dumps(receipt, indent=2) + '\n')
print(json.dumps(receipt), flush=True)
