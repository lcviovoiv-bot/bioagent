"""Authority v2 must never enter a legacy RPC execution handler."""
import json
import unittest
import threading
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import test_rpc

class AuthorizedRouteBoundary(unittest.TestCase):
    def test_old_server_refuses_all_v2_routes_without_entering_executor(self):
        fixture = test_rpc.RpcContractTests(methodName="runTest")
        fixture.setUp()
        try:
            # Wait for the actual serve_forever loop, not merely Thread.start.
            # Slow Windows stdlib/thread initialization is not a route rejection.
            ready = threading.Event()
            fixture.server.service_actions = ready.set
            self.assertTrue(ready.wait(30), "legacy RPC server did not become ready")
            root = f"http://127.0.0.1:{fixture.server.server_port}/v2/authorized-runs"
            headers = {"Authorization": f"Bearer {fixture.config.token}", "Content-Type": "application/json",
                       "Idempotency-Key": f"{fixture.run_id}:1", "X-Biogenius-Execution-Ticket": "BAEG2.not-authority-for-v1"}
            with patch.object(fixture.app, "execute", side_effect=AssertionError("legacy execute entered")) as execute:
                for method, path in [("POST", "/execute"), ("GET", "/" + fixture.run_id), ("DELETE", "/" + fixture.run_id)]:
                    body = json.dumps(fixture.payload).encode() if method == "POST" else None
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(root + path, data=body, headers=headers, method=method), timeout=30)
                    self.assertEqual(error.exception.code, 404)
                    error.exception.close()
                execute.assert_not_called()
                self.assertEqual(fixture.calls, 0)
        finally:
            fixture.tearDown()

if __name__ == "__main__":
    unittest.main()

