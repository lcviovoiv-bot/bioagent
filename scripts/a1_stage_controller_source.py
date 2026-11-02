"""Create the exact reviewed source subset for the offline controller probe."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--source', type=Path, required=True, help='upstream biomni package directory')
    parser.add_argument('--destination', type=Path, required=True, help='new private snapshot directory')
    args=parser.parse_args()
    records=json.loads(args.manifest.read_text(encoding='utf-8'))
    names=[x['name'] for x in records]
    if not records or len(set(names))!=len(names): raise ValueError('invalid source list')
    for entry in records:
        name=entry['name']; part=PurePosixPath(name)
        if part.is_absolute() or any(x in ('', '.', '..') for x in part.parts) or '\\' in name or not re.fullmatch(r'[a-f0-9]{64}',entry['sha256']): raise ValueError('invalid entry')
        source=args.source.joinpath(*part.parts)
        if source.is_symlink() or not source.is_file() or hashlib.sha256(source.read_bytes()).hexdigest()!=entry['sha256']: raise ValueError('source mismatch: '+name)
    args.destination.mkdir(exist_ok=False)
    package=args.destination/'biomni'; package.mkdir()
    for entry in records:
        rel=PurePosixPath(entry['name']); source=args.source.joinpath(*rel.parts); dest=package.joinpath(*rel.parts)
        dest.parent.mkdir(parents=True,exist_ok=True); data=source.read_bytes()
        if hashlib.sha256(data).hexdigest()!=entry['sha256']: raise ValueError('source changed')
        with dest.open('xb') as out: out.write(data)
    (args.destination/'files.json').write_bytes(args.manifest.read_bytes())
    print(json.dumps({'sourceFiles':len(records),'hashesMatch':True,'subsetOnly':True}))


if __name__=='__main__': main()
