# GCP Linux conditional test verification — 2026-11-03

Transferred only the two source modules, the original test module and a standard-library runner to a fresh temporary directory on biomni-a1. SSH read-only preflight verified Linux 6.8.0-1070-gcp, Python 3.10.12 and util-linux unshare 2.37.2. Payload source hashes and exact source commit are in manifest.json.

Both requested tests ran and passed without skips: detached descendant survival after process-group termination, and escaped-grandchild termination under PID namespace teardown. Raw log and machine-readable result are included. biomni-rpc.service remained active before and after the run. No dependencies installed, service restart, configuration or capability-flag change occurred. This is host-specific process-lifecycle evidence, not full sandbox, resource-isolation or real tool-count acceptance.
