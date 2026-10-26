"""Local/static proposal validation only; never starts a unit, namespace or provider."""
import ast
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
CHECK = ROOT / "deploy/tencent-cloud/biomni-isolation-check"
spec = importlib.util.spec_from_file_location("isolation_check_bootstrap", CHECK / "bootstrap.py")
bootstrap = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bootstrap)


class IsolationCheckProposalTests(unittest.TestCase):
    def make_bundle(self, root):
        (root / "code").mkdir()
        for relative in ("bootstrap.py", "probe.py", "code/locked.py"):
            (root / relative).write_text("# fixed\n", encoding="ascii")
        files = {p.relative_to(root).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                 for p in root.rglob("*") if p.is_file()}
        raw = json.dumps({"commit": bootstrap.COMMIT, "files": files}).encode()
        (root / "source-manifest.json").write_bytes(raw)
        return hashlib.sha256(raw).hexdigest()

    def test_proposal_scripts_parse_without_executing_host_actions(self):
        for path in CHECK.glob("*.py"):
            ast.parse(path.read_text(encoding="utf8"), filename=str(path))

    def test_unit_has_bounded_private_oneshot_and_only_own_delegation(self):
        unit = (CHECK / "biogenius-isolation-check-c0465ef9.service").read_text()
        for setting in ("Type=oneshot", "User=biogenius-isocheck", "Delegate=cpu memory pids",
                        "DelegateSubgroup=supervisor", "CPUQuota=100%", "MemoryMax=384M",
                        "MemorySwapMax=0", "TasksMax=64", "TimeoutStartSec=180",
                        "KillMode=control-group", "PrivateNetwork=yes", "NoNewPrivileges=yes"):
            self.assertIn(setting, unit)
        self.assertNotIn("\n[Install]", unit)
        self.assertNotIn("User=root", unit)
        self.assertIn("ReadWritePaths=/sys/fs/cgroup/system.slice/biogenius-isolation-check-c0465ef9.service", unit)
        families = next(line.split("=", 1)[1].split() for line in unit.splitlines()
                        if line.startswith("RestrictAddressFamilies="))
        self.assertEqual(set(families), {"AF_UNIX", "AF_NETLINK"})

    def test_manifest_requires_exact_approved_hash_and_unchanged_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            digest = self.make_bundle(root)
            bootstrap.verify_manifest(root, digest)
            with self.assertRaisesRegex(ValueError, "approved_manifest_hash_required"):
                bootstrap.verify_manifest(root, "")
            with self.assertRaisesRegex(ValueError, "source_manifest_changed"):
                bootstrap.verify_manifest(root, "0" * 64)
            (root / "code/locked.py").write_text("# changed\n", encoding="ascii")
            with self.assertRaisesRegex(ValueError, "source_file_changed"):
                bootstrap.verify_manifest(root, digest)

    def test_extra_importable_source_is_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            digest = self.make_bundle(root)
            (root / "code/unapproved.py").write_text("# extra\n", encoding="ascii")
            with self.assertRaisesRegex(ValueError, "source_file_set_changed"):
                bootstrap.verify_manifest(root, digest)

    def test_previous_result_blocks_a_new_probe_without_overwriting_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            bootstrap.refuse_prior_result(root)
            (root / "result.json").write_text('{"status":"blocked"}', encoding="ascii")
            with self.assertRaisesRegex(ValueError, "prior_check_evidence_requires_review"):
                bootstrap.refuse_prior_result(root)
            self.assertEqual((root / "result.json").read_text(), '{"status":"blocked"}')

    def test_probe_uses_existing_backend_without_network_or_model_modules(self):
        source = (CHECK / "probe.py").read_text()
        tree = ast.parse(source)
        imports = {alias.name.split(".")[0] for node in ast.walk(tree) if isinstance(node, ast.Import) for alias in node.names}
        self.assertFalse(imports & {"socket", "requests", "urllib", "model_broker", "ledgered_model_broker"})
        self.assertIn('backend.execute_reviewed("find_restriction_sites"', source)
        self.assertIn('"memoryMb": 192', source)
        self.assertIn("verify_source_lock", source)
        self.assertIn('"leftoverRunCgroups"', source)


if __name__ == "__main__":
    unittest.main()
