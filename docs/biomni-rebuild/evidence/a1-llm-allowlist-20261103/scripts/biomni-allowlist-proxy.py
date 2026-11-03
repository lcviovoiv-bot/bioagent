#!/usr/bin/env python3
"""Minimal local HTTP CONNECT proxy for A1 egress (loopback only)."""
from __future__ import annotations
import select
import socket
import socketserver
import threading

ALLOW_HOSTS = {
    "api.deepseek.com",
    "api.openai.com",
    "api.anthropic.com",
    "generativelanguage.googleapis.com",
}
LISTEN = ("127.0.0.1", 3128)
BUF = 65536

class Handler(socketserver.StreamRequestHandler):
    def handle(self) -> None:
        try:
            line = self.rfile.readline(65536).decode("iso-8859-1", "replace").strip()
            if not line:
                return
            parts = line.split()
            if len(parts) < 2 or parts[0].upper() != "CONNECT":
                self.wfile.write(b"HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n")
                return
            hostport = parts[1]
            host, _, port_s = hostport.partition(":")
            port = int(port_s or "443")
            # drain headers
            while True:
                h = self.rfile.readline(65536)
                if h in (b"\r\n", b"\n", b""):
                    break
            if host.lower() not in ALLOW_HOSTS:
                self.wfile.write(b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
                return
            remote = socket.create_connection((host, port), timeout=30)
            self.wfile.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
            self._relay(self.connection, remote)
        except Exception:
            try:
                self.wfile.write(b"HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n")
            except Exception:
                pass

    def _relay(self, a: socket.socket, b: socket.socket) -> None:
        sockets = [a, b]
        try:
            while True:
                r, _, x = select.select(sockets, [], sockets, 300)
                if x or not r:
                    break
                for src in r:
                    dst = b if src is a else a
                    data = src.recv(BUF)
                    if not data:
                        return
                    dst.sendall(data)
        finally:
            try: a.close()
            except Exception: pass
            try: b.close()
            except Exception: pass

class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

if __name__ == "__main__":
    with Server(LISTEN, Handler) as srv:
        srv.serve_forever()
