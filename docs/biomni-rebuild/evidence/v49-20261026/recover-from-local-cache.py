"""One-off recovery of the fixed public package; verify all cache archives."""
from pathlib import Path
from urllib.parse import urlsplit
import hashlib
import json
import os

root = Path('/opt/biogenius-acceptance-20261026')
lock = json.loads((root / 'package-lock.json').read_text())['packages']
replacement = root / 'gcc-verified.conda'
package = next(item for item in lock if item['name'] == 'gcc_impl_linux-64')

def digest(path):
    value = hashlib.sha256()
    with path.open('rb') as stream:
        while block := stream.read(128 * 1024):
            value.update(block)
    return value.hexdigest()

assert replacement.is_file() and not replacement.is_symlink()
assert replacement.stat().st_size == package['size'] and digest(replacement) == package['sha256']
source = urlsplit(package['url'])
target = root / 'packages' / 'https' / source.netloc / source.path.lstrip('/')
assert target.resolve().is_relative_to(root / 'packages') and not target.is_symlink()
os.replace(replacement, target)
verified, total = [], 0
for item in lock:
    source = urlsplit(item['url'])
    path = root / 'packages' / 'https' / source.netloc / source.path.lstrip('/')
    assert path.resolve().is_relative_to(root / 'packages') and not path.is_symlink()
    assert path.stat().st_size == item['size'] and digest(path) == item['sha256'], item['name']
    verified.append(item['name'])
    total += item['size']
receipt = dict(status='verified', packageCount=len(verified), archiveBytes=total,
               recoveredPackage=package['name'], recoveredSha256=package['sha256'],
               recoveryRoute='local-official-download-sha256-then-SSH-transfer')
(root / 'archive-verification.json').write_text(json.dumps(receipt, indent=2) + '\n')
print(json.dumps(receipt), flush=True)
