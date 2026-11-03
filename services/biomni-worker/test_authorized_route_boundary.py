"""Authority v2 must never enter a legacy RPC execution handler."""
import json
import unittest
import threading
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import test_rpc

class AuthorizedRouteBoundary(unittest.TestCase):
    def test_unconfigured_gateway_refuses_v2_routes_without_legacy_fallback(self):
        fixture = test_rpc.RpcContractTests(methodName="runTest")
        fixture.setUp()
        try:
            # Wait for the actual serve_forever loop, not merely Thread.start.
            # Slow Windows stdlib/thread initialization is not a route rejection.
            ready = threading.Event()
            fixture.server.service_actions = ready.set
            self.assertTrue(ready.wait(30), "RPC server did not become ready")
            root = f"http://127.0.0.1:{fixture.server.server_port}/v2/authorized-runs"
            headers = {"Authorization": f"Bearer {fixture.config.token}", "Content-Type": "application/json",
                       "Idempotency-Key": f"{fixture.run_id}:1", "X-Biogenius-Execution-Ticket": "BAEG2.not-authority-for-v1"}
            self.assertIsNone(fixture.app.authorized_gateway)
            with patch.object(fixture.app, "execute", side_effect=AssertionError("legacy execute entered")) as execute, \
                 patch.object(fixture.app, "get_status", side_effect=AssertionError("legacy status entered")) as get_status, \
                 patch.object(fixture.app, "cancel", side_effect=AssertionError("legacy cancel entered")) as cancel:
                for method, path in [("POST", "/execute"), ("GET", "/" + fixture.run_id), ("DELETE", "/" + fixture.run_id)]:
                    body = json.dumps(fixture.payload).encode() if method == "POST" else None
                    with self.assertRaises(HTTPError) as error:
                        urlopen(Request(root + path, data=body, headers=headers, method=method), timeout=30)
                    self.assertEqual(error.exception.code, 503)
                    self.assertEqual(json.loads(error.exception.read()), {"error": "authorized_dispatch_unavailable"})
                    error.exception.close()
                execute.assert_not_called()
                get_status.assert_not_called()
                cancel.assert_not_called()
                self.assertEqual(fixture.calls, 0)
        finally:
            fixture.tearDown()

if __name__ == "__main__":
    unittest.main()

