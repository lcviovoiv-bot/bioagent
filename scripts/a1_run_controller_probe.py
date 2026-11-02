"""Assemble and run a no-network controller probe from reviewed local inputs.

The source snapshot must contain biomni/ and files.json. This is a functional
fixture, not a production launcher; it intentionally invokes a synthetic model.
"""
import argparse
from pathlib import Path
import subprocess
import sys
import tarfile


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--wheel-dir', type=Path, required=True)
    parser.add_argument('--source-snapshot', type=Path, required=True)
    parser.add_argument('--archive', type=Path, required=True, help='new file; retained as evidence')
    parser.add_argument('--docker', default='docker')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    config = root / 'config/biomni/controller-probe'
    if (args.source_snapshot / 'files.json').read_bytes() != (config / 'source-files.json').read_bytes():
        raise ValueError('source snapshot manifest differs from reviewed manifest')
    with tarfile.open(args.archive, 'x') as tar:
        for source, name in ((args.wheel_dir, 'wheels'), (args.source_snapshot, 'source'),
            (config / 'wheel-manifest.json', 'manifest.json'),
            (config / 'requirements-linux-x86_64-py312.lock', 'requirements.lock'),
            (root / 'scripts/a1_controller_offline_probe.py', 'probe.py'),
            (root / 'services/biomni-worker/a1_runtime_manifest.py', 'verify_manifest.py')):
            tar.add(source, arcname=name, recursive=True)
    bootstrap = "import sys,tarfile,pathlib; p=pathlib.Path('/tmp/context'); p.mkdir(); tarfile.open(fileobj=sys.stdin.buffer,mode='r|').extractall(p,filter='data'); exec(compile((p/'probe.py').read_bytes(),str(p/'probe.py'),'exec'))"
    cmd = [args.docker, 'run', '--rm', '-i', '--pull=never', '--network=none', '--read-only',
        '--user=65534:65534', '--memory=768m', '--memory-swap=768m', '--pids-limit=64', '--cpus=0.5',
        '--cap-drop=ALL', '--security-opt=no-new-privileges', '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=600m,mode=1777',
        '--workdir', '/tmp', '--entrypoint', '/usr/local/bin/python',
        'python@sha256:d50fb7611f86d04a3b0471b46d7557818d88983fc3136726336b2a4c657aa30b', '-B', '-c', bootstrap]
    with args.archive.open('rb') as archive:
        result = subprocess.run(cmd, stdin=archive, timeout=300, check=False)
    sys.exit(result.returncode)


if __name__ == '__main__':
    main()
