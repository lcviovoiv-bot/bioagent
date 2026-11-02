"""Hash-lock wheels selected by the actual Linux offline resolver."""
import hashlib, json, re, sys
from pathlib import Path
from urllib.parse import unquote, urlparse
wheelhouse = Path('/vol8/home/hnyy_lc/a1-controller-import-linux-20261103/v3-input/wheels')
report = json.loads(Path(sys.argv[1]).read_text())
assert report['environment']['sys_platform'] == 'linux'
assert report['environment']['platform_machine'] == 'aarch64'
assert report['environment']['python_version'] == '3.11'
lines = []
for item in report['install']:
    meta, download = item['metadata'], item['download_info']
    url = urlparse(download['url'])
    path = Path(unquote(url.path))
    digest = download['archive_info']['hashes']['sha256']
    name, version = meta['name'], meta['version']
    if url.scheme != 'file' or url.netloc or path.parent != wheelhouse or path.suffix != '.whl' or path.is_symlink():
        raise SystemExit('NON_LOCAL_WHEEL')
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise SystemExit('WHEEL_HASH_MISMATCH')
    if not re.fullmatch(r'[A-Za-z0-9_.-]+', name) or not re.fullmatch(r'[A-Za-z0-9_.+!-]+', version) or not re.fullmatch(r'[0-9a-f]{64}', digest):
        raise SystemExit('INVALID_LOCK_ITEM')
    lines.append(f'{name}=={version} --hash=sha256:{digest}')
if not lines:
    raise SystemExit('EMPTY_LOCK')
Path(sys.argv[2]).write_text('\n'.join(sorted(lines, key=str.lower)) + '\n')
print('LOCKED_LINUX_WHEELS=' + str(len(lines)))
