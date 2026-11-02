"""Run the fixed local MCP success fixture; no server/config/command arguments."""
import asyncio
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "biomni-worker"))
from mcp_stdio_adapter import run_fixture_case

if __name__ == "__main__":
    if len(sys.argv) != 1:
        raise SystemExit("This local fixture smoke command accepts no arguments")
    result = asyncio.run(run_fixture_case())
    print(json.dumps(result, ensure_ascii=False))
    raise SystemExit(0 if result["status"] == "completed" and result["fixture_exited"] else 1)
