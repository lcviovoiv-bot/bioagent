#!/usr/bin/env python3
"""Produce hashes after a trusted, offline Next build; never performs a build."""
import argparse, importlib.util, json, os, sys
from pathlib import Path
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--checkout',required=True);parser.add_argument('--node',required=True);parser.add_argument('--output',required=True);args=parser.parse_args()
    root=Path(args.checkout).resolve(strict=True);out=Path(args.output).resolve(strict=False)
    if root==out or root in out.parents: raise RuntimeError('manifest must be outside checkout')
    spec=importlib.util.spec_from_file_location('isolated_next',Path(__file__).with_name('payment-next-isolated.py'))
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    result=module.checkout_snapshot(root,args.node)
    flags=os.O_WRONLY|os.O_CREAT|os.O_EXCL|getattr(os,'O_NOFOLLOW',0)
    fd=os.open(out,flags,0o600)
    with os.fdopen(fd,'w',encoding='utf8') as file: json.dump(result,file,sort_keys=True);file.write('\n')
    print('manifest created; transfer and approve it through the trusted build channel')
if __name__=='__main__':
    try: main()
    except Exception: print('manifest creation refused or failed',file=sys.stderr);sys.exit(1)
