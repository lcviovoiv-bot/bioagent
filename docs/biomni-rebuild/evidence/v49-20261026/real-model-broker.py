"""Private, bounded DeepSeek broker for the V49 live acceptance run."""
from __future__ import annotations

import json
import os
from pathlib import Path
import stat
import struct
import sys
import threading
from typing import Any


WORKER = Path("/opt/biogenius-acceptance-20261025/v49-code/services/biomni-worker")
CREDENTIAL = Path(os.environ.get("CREDENTIALS_DIRECTORY", "/nonexistent")) / "provider.json"
AUDIT = Path("/var/lib/biogenius-model-acceptance-v49/audit-r-discovery.jsonl")
AUDIT_LOCK = threading.Lock()
AUDIT_BYTES_LIMIT = 8 * 1024 * 1024
_BROKER: Any = None

if str(WORKER) not in sys.path:
    sys.path.insert(0, str(WORKER))
import model_broker as _mb  # noqa: E402


def _service_read_acl(fd: int) -> bool:
    """systemd255 exposes root-owned credentials using a named-user read ACL."""
    try:
        if os.geteuid() == 0:
            return False
        raw = os.getxattr(fd, 'system.posix_acl_access')
        if len(raw) < 4 or (len(raw) - 4) % 8 or struct.unpack('<I', raw[:4])[0] != 2:
            return False
        objects, users = {}, []
        for tag, permissions, identity in struct.iter_unpack('<HHI', raw[4:]):
            if tag == 2:
                users.append((identity, permissions))
            elif tag in {1, 4, 16, 32} and tag not in objects and identity == 0xffffffff:
                objects[tag] = permissions
            else:
                return False
        return objects == {1: 4, 4: 0, 16: 4, 32: 0} and users == [(os.geteuid(), 4)]
    except (OSError, ValueError, struct.error):
        return False


def _credential_bytes(path: Path) -> bytes:
    """Read a private systemd credential (0400 or service-group-only 0440)."""
    if os.name != "posix" or not hasattr(os, "geteuid"):
        raise _mb.BrokerError(503, "broker_private_config_unavailable")
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0))
        try:
            info = os.fstat(fd)
            print(json.dumps({'credentialFileMetadata': {'uid': info.st_uid, 'processUid': os.geteuid(),
                'gid': info.st_gid, 'processGid': os.getegid(),
                'mode': oct(stat.S_IMODE(info.st_mode)), 'links': info.st_nlink,
                'regular': stat.S_ISREG(info.st_mode)}}), flush=True)
            private_mode = stat.S_IMODE(info.st_mode) == 0o400 or (
                stat.S_IMODE(info.st_mode) == 0o440 and info.st_uid == 0 and _service_read_acl(fd))
            if (not stat.S_ISREG(info.st_mode) or info.st_uid not in {0, os.geteuid()}
                    or not private_mode or info.st_nlink != 1
                    or info.st_size > 16_384):
                raise _mb.BrokerError(503, "broker_private_config_unavailable")
            result = bytearray()
            while len(result) <= 16_384:
                chunk = os.read(fd, min(4096, 16_385 - len(result)))
                if not chunk:
                    break
                result.extend(chunk)
            if len(result) > 16_384:
                raise _mb.BrokerError(503, "broker_private_config_unavailable")
            return bytes(result)
        finally:
            os.close(fd)
    except _mb.BrokerError:
        raise
    except OSError:
        raise _mb.BrokerError(503, "broker_private_config_unavailable") from None


def _load_broker_config() -> _mb.BrokerConfig:
    try:
        value = json.loads(_credential_bytes(CREDENTIAL).decode("utf-8"), object_pairs_hook=_mb._unique_object)
        if not isinstance(value, dict) or set(value) != {"apiKey", "clientToken", "model", "allowedModels"}:
            raise ValueError
        api_key, client_token, model, allowed = (value["apiKey"], value["clientToken"], value["model"], value["allowedModels"])
        if not isinstance(allowed, list) or any(not isinstance(item, str) for item in allowed):
            raise ValueError
        config = _mb.BrokerConfig(
            api_key=api_key,
            client_token=client_token,
            model=model,
            allowed_models=frozenset(allowed),
            max_requests=3,
            max_total_completion_tokens=6144,
            max_completion_tokens=2048,
            max_request_bytes=65_536,
            max_response_bytes=1_048_576,
            max_message_chars=24_000,
            max_messages=64,
            max_concurrency=1,
            timeout_seconds=90,
            thinking_disabled=True,
        )
        _mb._validate_config(config)
        return config
    except _mb.BrokerError:
        raise
    except (ValueError, TypeError, KeyError, UnicodeError):
        raise _mb.BrokerError(503, "broker_private_config_unavailable") from None


def _audit_file() -> int:
    flags = os.O_WRONLY | os.O_APPEND | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
    try:
        fd = os.open(AUDIT, flags, 0o600)
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1
                or info.st_size > AUDIT_BYTES_LIMIT):
            os.close(fd)
            raise _mb.BrokerError(503, "broker_audit_unavailable")
        return fd
    except _mb.BrokerError:
        raise
    except OSError:
        raise _mb.BrokerError(503, "broker_audit_unavailable") from None


def _redact(text: str, secrets: tuple[str, ...]) -> str:
    for secret in secrets:
        if secret:
            text = text.replace(secret, "[REDACTED]")
    return text


def _audit(request_body: bytes, response_body: bytes, config: _mb.BrokerConfig) -> None:
    # ModelBroker.complete returned only after validating its JSON shape and
    # rejecting any response that reflects either credential. Redact request
    # text too, in case a caller included credential-like material in a prompt.
    try:
        request_value = json.loads(request_body.decode("utf-8"))
        response_value = json.loads(response_body.decode("utf-8"))
        secrets = (config.api_key, config.client_token)
        def scrub(value: Any) -> Any:
            if isinstance(value, str):
                return _redact(value, secrets)
            if isinstance(value, list):
                return [scrub(item) for item in value]
            if isinstance(value, dict):
                return {scrub(key): scrub(item) for key, item in value.items()}
            return value
        record = {"request": scrub(request_value), "response": scrub(response_value)}
        line = (json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
    except (UnicodeError, ValueError, TypeError):
        raise _mb.BrokerError(503, "broker_audit_unavailable") from None
    if len(line) > config.max_request_bytes + config.max_response_bytes + 4096:
        raise _mb.BrokerError(503, "broker_audit_unavailable")
    with AUDIT_LOCK:
        fd = _audit_file()
        try:
            current = os.fstat(fd).st_size
            if current + len(line) > AUDIT_BYTES_LIMIT:
                raise _mb.BrokerError(503, "broker_audit_unavailable")
            view = memoryview(line)
            while view:
                count = os.write(fd, view)
                if count <= 0:
                    raise _mb.BrokerError(503, "broker_audit_unavailable")
                view = view[count:]
            os.fsync(fd)
        except OSError:
            raise _mb.BrokerError(503, "broker_audit_unavailable") from None
        finally:
            os.close(fd)


class AuditedBroker(_mb.ModelBroker):
    def complete(self, body: bytes) -> bytes:
        response = super().complete(body)
        _audit(body, response, self.config)
        return response


class AcceptanceServer(_mb._Server):
    allow_reuse_address = False


def main() -> int:
    global _BROKER
    if os.geteuid() in {0, 63952}:
        print('broker_independent_identity_required', flush=True)
        return 2
    try:
        _BROKER = AuditedBroker(_load_broker_config())
        server = AcceptanceServer(("127.0.0.1", 18792), _BROKER)
    except _mb.BrokerError as error:
        print(error.code, flush=True)
        return 2
    try:
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        return 0
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
