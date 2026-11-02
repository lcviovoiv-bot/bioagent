"""Trusted controller call identities, persisted before a model HTTP send.

No prompts, responses or capabilities are written. Automatic retries are disabled;
reusing the same request object preserves its identity and rejects changed bytes.
New logical invocations (including identical prompts) receive distinct IDs.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import stat
import threading
import uuid


class RequestJournalError(Exception):
    pass


class ModelRequestJournal:
    def __init__(self, directory: Path, run_id: str, revision: int, endpoint: str):
        if (not isinstance(run_id, str) or not 1 <= len(run_id) <= 256
                or any(ord(c) < 33 or ord(c) > 126 for c in run_id)
                or type(revision) is not int or not 1 <= revision <= 1_000_000):
            raise RequestJournalError("model_request_scope_invalid")
        self.directory = Path(directory).absolute()
        self.run_id, self.revision, self.endpoint = run_id, str(revision), endpoint
        self._lock = threading.Lock()
        self._requests = {}
        try:
            parent = self.directory.parent.lstat()
            if not stat.S_ISDIR(parent.st_mode) or stat.S_ISLNK(parent.st_mode):
                raise OSError()
            if os.name == "posix" and (parent.st_uid != os.geteuid() or stat.S_IMODE(parent.st_mode) != 0o700):
                raise OSError()
            # Replaying a controller must not reset its request journal.
            self.directory.mkdir(mode=0o700)
            if os.name == "posix":
                parent_fd = os.open(self.directory.parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
                try:
                    os.fsync(parent_fd)
                finally:
                    os.close(parent_fd)
        except OSError:
            raise RequestJournalError("model_request_journal_unavailable") from None

    def bind(self, request) -> None:
        if request.method != "POST" or str(request.url) != self.endpoint:
            raise RequestJournalError("model_request_destination_invalid")
        body = request.content
        if not isinstance(body, bytes) or not 0 < len(body) <= 65_536:
            raise RequestJournalError("model_request_body_invalid")
        digest = hashlib.sha256(body).hexdigest()
        with self._lock:
            prior = self._requests.get(id(request))
            if prior is not None:
                if prior[0] is not request or prior[1] != digest:
                    raise RequestJournalError("model_request_identity_conflict")
                request_id = prior[2]
            else:
                if len(self._requests) >= 128:
                    raise RequestJournalError("model_request_journal_limit")
                request_id = "call-" + uuid.uuid4().hex
                record = {"schema": 1, "runId": self.run_id, "revision": self.revision,
                          "requestId": request_id, "payloadSha256": digest, "status": "prepared"}
                try:
                    fd = os.open(self.directory / (request_id + ".json"),
                                 os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
                    with os.fdopen(fd, "wb") as stream:
                        stream.write(json.dumps(record, sort_keys=True).encode("utf-8"))
                        stream.flush()
                        os.fsync(stream.fileno())
                    if os.name == "posix":
                        directory_fd = os.open(self.directory, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
                        try:
                            os.fsync(directory_fd)
                        finally:
                            os.close(directory_fd)
                except OSError:
                    # A partially persisted record never grants permission to send.
                    raise RequestJournalError("model_request_journal_unavailable") from None
                self._requests[id(request)] = (request, digest, request_id)
            request.headers["Idempotency-Key"] = request_id
            request.headers["X-Biogenius-Request-Id"] = request_id
            request.headers["X-Biogenius-Run-Id"] = self.run_id
            request.headers["X-Biogenius-Revision"] = self.revision

    async def bind_async(self, request) -> None:
        self.bind(request)
