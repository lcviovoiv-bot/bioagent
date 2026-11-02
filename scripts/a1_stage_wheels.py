"""Copy a reviewed candidate wheel set into a new, isolated directory.

This checks bytes against the supplied manifest, not provenance or runtime safety.
The destination must be new and private; no existing directory is modified.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import re
from pathlib import Path


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--manifest', required=True, type=Path)
    parser.add_argument('--source', required=True, type=Path)
    parser.add_argument('--destination', required=True, type=Path)
    args = parser.parse_args()
    manifest = json.loads(args.manifest.read_text(encoding='utf-8'))
    items = manifest['artifacts']
    names = [item['name'] for item in items]
    if (not items or len(items) > 512 or len(set(names)) != len(names)
        or any(not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._+-]{0,199}\.whl', name) for name in names)
        or any(not re.fullmatch(r'[a-f0-9]{64}', item['sha256']) for item in items)):
        raise ValueError('invalid manifest artifact list')
    if args.source.is_symlink() or not args.source.is_dir():
        raise ValueError('source must be a trusted directory')
    for item in items:
        path = args.source / item['name']
        if path.is_symlink() or not path.is_file() or digest(path) != item['sha256']:
            raise ValueError('source artifact invalid: ' + item['name'])
    args.destination.mkdir(parents=False, exist_ok=False)
    for item in items:
        src, dst = args.source / item['name'], args.destination / item['name']
        with src.open('rb') as reader, dst.open('xb') as writer:
            for block in iter(lambda: reader.read(1024 * 1024), b''):
                writer.write(block)
        if digest(dst) != item['sha256']:
            raise ValueError('copied artifact invalid: ' + item['name'])
    if {p.name for p in args.destination.iterdir()} != set(names):
        raise ValueError('unexpected destination entry')
    print(json.dumps({'artifacts': len(names), 'directorySetExact': True, 'hashesMatch': True}))


if __name__ == '__main__':
    main()
