"""Minimal loopback-only HTTP CONNECT proxy for an SSH reverse tunnel."""

from __future__ import annotations

import select
import socket
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Proxy(BaseHTTPRequestHandler):
    timeout = 30

    def log_message(self, _format: str, *_args: object) -> None:
        pass

    def do_CONNECT(self) -> None:
        host, _, raw_port = self.path.partition(":")
        try:
            upstream = socket.create_connection((host, int(raw_port or "443")), self.timeout)
        except OSError as error:
            self.send_error(502, str(error))
            return
        self.send_response(200, "Connection established")
        self.end_headers()
        sockets = (self.connection, upstream)
        try:
            while True:
                readable, _, _ = select.select(sockets, (), (), self.timeout)
                if not readable:
                    return
                for source in readable:
                    data = source.recv(65536)
                    if not data:
                        return
                    (upstream if source is self.connection else self.connection).sendall(data)
        finally:
            upstream.close()

    def do_GET(self) -> None:
        self.send_error(405, "HTTPS CONNECT only")

    do_POST = do_GET


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 18081), Proxy).serve_forever()
