import importlib.util
from pathlib import Path
import unittest

path = Path(__file__).resolve().parents[1] / "services" / "biomni-worker" / "a1_docker_policy.py"
spec = importlib.util.spec_from_file_location("a1_docker_policy", path)
module = importlib.util.module_from_spec(spec)
import sys
sys.modules[spec.name] = module
spec.loader.exec_module(module)


def budget(**changes):
    data = dict(total_memory_mib=512, controller_memory_mib=128, payload_memory_mib=384,
                total_cpu_millis=1000, controller_cpu_millis=250, payload_cpu_millis=750,
                cumulative_cpu_millis=10000, pids=32, scratch_mib=64, wall_seconds=600)
    data.update(changes)
    return module.ResourceEnvelope(**data)


class DockerPolicyTest(unittest.TestCase):
    def test_fixed_payload_restrictions_and_no_host_mounts_or_secrets(self):
        image = "registry.invalid/biomni/a1@sha256:" + "a" * 64
        args = module.payload_create_argv("run-123", image, budget())
        for expected in ("--network=none", "--read-only", "--user=65534:65534", "--cap-drop=ALL",
                         "--security-opt=no-new-privileges", "--log-driver=none", "--pull=never"):
            self.assertIn(expected, args)
        self.assertEqual(args[args.index("--memory") + 1], str(384 * 1024 * 1024))
        self.assertEqual(args[args.index("--memory-swap") + 1], str(384 * 1024 * 1024))
        self.assertEqual(args[args.index("--cpus") + 1], "0.750")
        self.assertEqual(args[-1], image)
        for text in ("--privileged", "--mount", "--volume", "docker.sock", "Authorization", "API_KEY"):
            self.assertFalse(any(text in arg for arg in args))
        self.assertFalse(any("run-123" in arg for arg in args))

    def test_rejects_unpinned_images_hostile_run_ids_and_overcommit(self):
        image = "registry.invalid/biomni/a1@sha256:" + "a" * 64
        for bad in ("ubuntu:latest", image + " --privileged", "-x@sha256:" + "a" * 64):
            with self.assertRaises(module.ContainerPolicyError): module.payload_create_argv("run-1", bad, budget())
        with self.assertRaises(module.ContainerPolicyError): module.payload_create_argv("run 1", image, budget())
        for changes in ({"payload_memory_mib": 385}, {"payload_cpu_millis": 751},
                        {"scratch_mib": 385}, {"pids": True}, {"wall_seconds": 0}):
            with self.assertRaises(module.ContainerPolicyError): budget(**changes).validate()

    def test_revocation_unknown_measurement_and_aggregate_cpu_fail_closed(self):
        assess = module.assess_running
        def check(authority, controller, payload, previous=(0, 0), controller_epoch="controller-1", payload_epoch="container-1"):
            return assess(authority=authority, controller_cpu_millis=controller, payload_cpu_millis=payload,
                          previous_controller_cpu_millis=previous[0], previous_payload_cpu_millis=previous[1],
                          controller_epoch=controller_epoch, payload_epoch=payload_epoch,
                          expected_controller_epoch="controller-1", expected_payload_epoch="container-1", budget=budget())
        self.assertEqual(check("revoked", None, None, (10, 10)), ("terminate_revoked", (10, 10)))
        self.assertEqual(check("unknown", 1, 1)[0], "unknown")
        self.assertEqual(check("active", None, 1)[0], "unknown")
        self.assertEqual(check("active", 1, 1, controller_epoch="controller-2")[0], "unknown")
        self.assertEqual(check("active", 1, 1, payload_epoch=None)[0], "unknown")
        self.assertEqual(check("active", 0, 8000, (6000, 1000)), ("unknown", (6000, 1000)))
        self.assertEqual(check("active", 8000, 0, (1000, 6000)), ("unknown", (1000, 6000)))
        self.assertEqual(check("active", 3000, 7000, (1, 2)), ("terminate_budget", (3000, 7000)))
        self.assertEqual(check("active", 20, 30, (1, 2)), ("continue", (20, 30)))


if __name__ == "__main__": unittest.main()
