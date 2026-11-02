#!/usr/bin/env python3
"""Freeze the exact reviewed job input; does not build or submit anything."""
import hashlib,pathlib
root=pathlib.Path(__file__).resolve().parents[1]
names=['go.mod','go.sum','schema/cny_refund_candidate.sql','refundcore/refund.go','refundcore/refund_test.go','refundcore/postgres_integration_test.go','scripts/tianhe-refund-go-pg.sbatch','scripts/refund-supervisor.py']
lines=[]
for name in sorted(names):
    p=root/name
    if p.is_symlink() or not p.is_file() or root not in p.resolve().parents:raise SystemExit('invalid source path')
    lines.append(hashlib.sha256(p.read_bytes()).hexdigest()+'  '+name+'\n')
(root/'SOURCES.sha256').write_bytes(''.join(lines).encode('ascii'))
print(hashlib.sha256((root/'SOURCES.sha256').read_bytes()).hexdigest())
