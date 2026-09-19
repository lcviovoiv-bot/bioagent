#!/usr/bin/env python3
"""One-shot dry-run E2E: claim + run_job against the local control plane."""
from __future__ import annotations

import os
import re
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
env: dict[str, str] = {}
for raw in (REPO / ".env").read_text(encoding="utf-8-sig").splitlines():
    m = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)=(.*)$", raw.strip())
    if m:
        env[m.group(1)] = m.group(2).strip().strip('"')
env.setdefault("BIOGENIUS_AGENT_POLL_SECONDS", "1")
env["BIOGENIUS_AGENT_DRY_RUN"] = "1"
env.setdefault("BIOGENIUS_CLOUD_URL", "http://127.0.0.1:43127")
env["BIOGENIUS_SCRATCH_ROOT"] = str(Path(tempfile.gettempdir()) / "biogenius-agent-e2e")
os.environ.update(env)

sys.path.insert(0, str(REPO / "deploy" / "hpc-agent"))
import biogenius_hpc_agent as agent_mod  # noqa: E402

agent = agent_mod.Agent()
print("agent_id:", agent.agent_id)
print("queues:", sorted(agent.queues))
print("pipelines:", agent.pipelines)
print("dry_run:", agent.dry_run)

response = agent.claim()
print("claim jobs:", len(response.get("jobs") or []))
print("cancel:", response.get("cancel"))
for job in response.get("jobs") or []:
    agent_mod.Agent.run_job(agent, job)
print("DONE")
