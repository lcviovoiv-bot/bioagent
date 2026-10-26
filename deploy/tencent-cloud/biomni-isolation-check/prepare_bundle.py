"""Local-only packaging of the pinned commit. No network or deployment operations."""
from pathlib import Path
import argparse
import hashlib
import io
import json
import shutil
import subprocess
import tarfile

COMMIT = "c0465ef975e123a86ba91d752c3b85b80940b5e5"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="New directory; never overwritten")
    args = parser.parse_args()
    here = Path(__file__).resolve().parent
    repo = here.parents[2]
    output = args.output.absolute()
    output.mkdir(parents=False, exist_ok=False)
    code = output / "code"
    code.mkdir()
    archive = subprocess.run(["git", "-C", str(repo), "archive", "--format=tar", COMMIT,
                              "services/biomni-worker", "upstream/biomni"],
                             check=True, capture_output=True, timeout=60).stdout
    with tarfile.open(fileobj=io.BytesIO(archive)) as source:
        if any(not (member.isdir() or member.isfile()) for member in source.getmembers()):
            raise ValueError("source_archive_links_refused")
        source.extractall(code, filter="data")
    for name in ("bootstrap.py", "probe.py"):
        shutil.copyfile(here / name, output / name)
    files = {path.relative_to(output).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
             for path in sorted(output.rglob("*")) if path.is_file()}
    proposals = {}
    for name in ("biogenius-isolation-check-c0465ef9.service", "config.env.example", "apparmor-profile.example", "README.md"):
        shutil.copyfile(here / name, output / name)
        proposals[name] = hashlib.sha256((output / name).read_bytes()).hexdigest()
    raw = (json.dumps({"commit": COMMIT, "files": files}, sort_keys=True, indent=2) + "\n").encode()
    (output / "source-manifest.json").write_bytes(raw)
    print(json.dumps({"commit": COMMIT, "files": len(files),
                      "manifestSha256": hashlib.sha256(raw).hexdigest(),
                      "proposalFileHashes": proposals, "output": str(output)}, indent=2))


if __name__ == "__main__":
    main()
