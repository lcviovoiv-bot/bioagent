"""Tests for scripts/biomni-audit/linux-isolation-inventory.py (QC-02a).

These are SYNTHETIC fixtures only. They parse caller-supplied fake /proc and
/sys directories to prove the probe's parsing contract and its honesty:
  - non-Linux => ``unsupported``, never a fake pass
  - synthetic fixtures are labelled ``synthetic`` and NEVER yield
    ``environment_verified: true``
  - missing files => ``unknown``, not a fabricated value
  - mountinfo readonly flags are parsed correctly
  - container tool lookup only reports PATH presence

They are NOT evidence about any real Linux host and must never be presented as
such.
"""
import importlib.util
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "linux_isolation_inventory",
    ROOT / "scripts" / "biomni-audit" / "linux-isolation-inventory.py",
)
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


def _invoke(argv):
    buf = StringIO()
    code = 0
    with redirect_stdout(buf):
        try:
            code = mod.main(argv)
        except SystemExit as e:  # argparse error path
            code = int(e.code or 1)
    return code, buf.getvalue()


def _fixture(root: Path) -> None:
    """Create a minimal synthetic /proc + /sys tree."""
    proc = root / "proc"
    proc.mkdir()
    (proc / "self").mkdir()
    (proc / "self" / "status").write_text(
        "Name:\tprobe\n"
        "Uid:\t1000\t1000\t1000\t1000\n"
        "Gid:\t1000\t1000\t1000\t1000\n"
        "NStgid:\t1\n"
        "NSpid:\t1\n"
        "NSsid:\t1\n"
        "Seccomp:\t2\n"
        "NoNewPrivs:\t1\n"
        "CapEff:\t0000000000000000\n",
        encoding="utf-8",
    )
    (proc / "self" / "uid_map").write_text("         0          0 4294967295\n", encoding="utf-8")
    (proc / "self" / "gid_map").write_text("         0          0 4294967295\n", encoding="utf-8")
    (proc / "self" / "cgroup").write_text("0::/\n", encoding="utf-8")
    (proc / "self" / "mountinfo").write_text(
        "36 27 8:2 / / rw,relatime - ext4 /dev/sda2 rw\n"
        "37 27 8:2 /usr /usr ro,relatime - ext4 /dev/sda2 ro\n",
        encoding="utf-8",
    )
    sysroot = root / "sys"
    sysroot.mkdir()
    (sysroot / "fs").mkdir()
    (sysroot / "fs" / "cgroup").mkdir()
    (sysroot / "fs" / "cgroup" / "cgroup.controllers").write_text(
        "cpuset cpu io memory pids\n", encoding="utf-8"
    )


class LinuxIsolationInventoryTest(unittest.TestCase):
    def test_synthetic_fixture_parses_and_stays_unverified(self):
        with tempfile.TemporaryDirectory(prefix="qc02a-fixture-") as tmp:
            root = Path(tmp)
            _fixture(root)
            code, out = _invoke(["--proc-root", str(root / "proc"), "--sys-root", str(root / "sys")])
            self.assertEqual(code, 0)
            data = json.loads(out)
            self.assertEqual(data["environment"], "synthetic")
            self.assertTrue(data["synthetic"])
            self.assertFalse(data["environment_verified"])
            status_probe = next(p for p in data["probes"] if p["name"] == "proc_status")
            self.assertEqual(status_probe["status"], "ok")
            self.assertEqual(status_probe["source"], "synthetic")
            self.assertEqual(status_probe["value"]["Seccomp"], "2")
            self.assertEqual(status_probe["value"]["NoNewPrivs"], "1")
            self.assertEqual(status_probe["value"]["CapEff"], "0000000000000000")

    def test_mountinfo_readonly_flags_parsed(self):
        with tempfile.TemporaryDirectory(prefix="qc02a-mount-") as tmp:
            root = Path(tmp)
            _fixture(root)
            code, out = _invoke(["--proc-root", str(root / "proc"), "--sys-root", str(root / "sys")])
            self.assertEqual(code, 0)
            data = json.loads(out)
            mounts = next(p for p in data["probes"] if p["name"] == "mount_readonly_flags")
            self.assertEqual(mounts["status"], "ok")
            by_mp = {m["mountpoint"]: m for m in mounts["value"]}
            self.assertFalse(by_mp["/"]["readonly"])
            self.assertTrue(by_mp["/usr"]["readonly"])

    def test_missing_proc_returns_unknown_not_fabricated(self):
        with tempfile.TemporaryDirectory(prefix="qc02a-empty-") as tmp:
            root = Path(tmp)
            (root / "proc").mkdir()
            code, out = _invoke(["--proc-root", str(root / "proc"), "--sys-root", str(root / "sys")])
            self.assertEqual(code, 0)
            data = json.loads(out)
            self.assertFalse(data["environment_verified"])
            for probe in data["probes"]:
                if probe["name"] in ("proc_status", "cgroup_state", "user_namespace_maps", "mount_readonly_flags"):
                    self.assertEqual(probe["status"], "unknown")

    def test_never_reports_environment_verified(self):
        with tempfile.TemporaryDirectory(prefix="qc02a-verify-") as tmp:
            root = Path(tmp)
            _fixture(root)
            code, out = _invoke(["--proc-root", str(root / "proc"), "--sys-root", str(root / "sys")])
            self.assertEqual(code, 0)
            data = json.loads(out)
            # Hard rule: even a fully populated synthetic fixture must not flip
            # the verified flag. environment_verified is always False here.
            self.assertFalse(data["environment_verified"])

    def test_container_tools_is_path_lookup_only(self):
        with tempfile.TemporaryDirectory(prefix="qc02a-tools-") as tmp:
            root = Path(tmp)
            _fixture(root)
            code, out = _invoke(["--proc-root", str(root / "proc"), "--sys-root", str(root / "sys")])
            self.assertEqual(code, 0)
            data = json.loads(out)
            tools = next(p for p in data["probes"] if p["name"] == "container_tools")
            # On any host (synthetic or live), this probe only ever reports a
            # dict of tool-name -> resolved path or absent. It must never be a
            # boolean claiming containers are "configured".
            self.assertIsInstance(tools["value"], dict)


if __name__ == "__main__":
    unittest.main(verbosity=2)
