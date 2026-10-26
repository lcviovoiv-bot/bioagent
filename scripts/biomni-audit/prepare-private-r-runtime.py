"""Explicit operator-only bootstrap for a private acceptance R environment.

Never called by the application or a generated tool. Downloads only the
official Micromamba archive, extracts one regular binary and records its hash.
Requires an explicit destination under /opt/biogenius-acceptance-*.
"""
from pathlib import Path
import argparse
import hashlib
import json
import os
import subprocess
import tarfile
from urllib.request import urlopen
from urllib.parse import urlsplit, urlunsplit


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--destination', required=True)
    args = parser.parse_args()
    root = Path(args.destination).absolute()
    if (root.parent != Path('/opt') or not root.name.startswith('biogenius-acceptance-')
            or root.is_symlink() or os.name != 'posix'):
        raise SystemExit('private_acceptance_destination_required')
    root.mkdir(mode=0o755, exist_ok=True)
    target = root / 'micromamba'
    archive = root / 'micromamba-official.tar.bz2'
    if target.exists() or archive.exists():
        raise SystemExit('bootstrap_destination_already_used')
    source = 'https://micro.mamba.pm/api/micromamba/linux-64/latest'
    digest, total = hashlib.sha256(), 0
    with urlopen(source, timeout=45) as response, archive.open('xb') as output:
        resolved = urlsplit(response.geturl())
        if resolved.scheme != 'https':
            raise SystemExit('https_archive_required')
        while True:
            data = response.read(64 * 1024)
            if not data:
                break
            total += len(data)
            if total > 20 * 1024 * 1024:
                raise SystemExit('bootstrap_archive_too_large')
            output.write(data)
            digest.update(data)
    with tarfile.open(archive, 'r:bz2') as package:
        member = package.getmember('bin/micromamba')
        if not member.isfile() or not 0 < member.size <= 30 * 1024 * 1024:
            raise SystemExit('bootstrap_binary_invalid')
        payload = package.extractfile(member).read(member.size + 1)
        if len(payload) != member.size:
            raise SystemExit('bootstrap_binary_truncated')
    with target.open('xb') as output:
        output.write(payload)
    target.chmod(0o755)
    version = subprocess.check_output([str(target), '--version'], text=True, timeout=10).strip()
    receipt = dict(source=source, resolved=urlunsplit((resolved.scheme, resolved.netloc, resolved.path, '', '')),
                   archiveBytes=total, archiveSha256=digest.hexdigest(),
                   binarySha256=hashlib.sha256(payload).hexdigest(), version=version,
                   scope='private-acceptance-runtime-only')
    (root / 'bootstrap-receipt.json').write_text(json.dumps(receipt, indent=2) + '\n')
    print(json.dumps(receipt), flush=True)


if __name__ == '__main__':
    main()
