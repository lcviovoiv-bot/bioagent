"""Small authenticated, fixed-destination model credential broker.

HTTP serving requires a trusted, run-bound durable ledger. Missing registration
fails closed. The broker accepts bounded OpenAI-compatible chat
requests, but never accepts a destination URL, custom headers or tool calls.
Run it in its own account/network namespace with a private config file.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import hashlib
import hmac
import secrets
import os
from pathlib import Path
import re
import socket
import stat
import threading
from typing import Any, Callable
from urllib.error import HTTPError, URLError
from urllib.request import HTTPSHandler, HTTPHandler, HTTPRedirectHandler, ProxyHandler, Request, build_opener
from llm_profile import validate_broker_profile, broker_temperature


UPSTREAM = "https://api.deepseek.com/chat/completions"
_MODEL = re.compile(r"deepseek-[a-z0-9][a-z0-9._-]{0,63}\Z")
_ROLES = {"system", "user", "assistant"}
PREPARED_MAX_REQUEST_BYTES = 24_000
PREPARED_MAX_RESPONSE_BYTES = 24_000
MODEL_BRIDGE_MAX_RESPONSE_BYTES = 1_048_576


class BrokerError(Exception):
    """Stable public error; intentionally has no upstream details."""

    def __init__(self, status: int, code: str):
        super().__init__(code)
        self.status = status
        self.code = code


@dataclass(frozen=True)
class BrokerConfig:
    api_key: str
    client_token: str
    model: str
    allowed_models: frozenset[str]
    max_request_bytes: int = 65_536
    max_response_bytes: int = 1_048_576
    max_message_chars: int = 24_000
    max_messages: int = 64
    max_completion_tokens: int = 8192
    max_total_completion_tokens: int = 131_072
    max_requests: int = 128
    max_concurrency: int = 4
    timeout_seconds: int = 90
    thinking_disabled: bool = False


@dataclass(frozen=True)
class PreparedModelRequest:
    """Trusted in-process value: exact final bytes, never reconstructed at send.

    This is not a Node admission or a provider-write gate. Guardian must still
    supply the separately reviewed final sender and persistent reservation.
    """
    provider_bytes: bytes = field(repr=False)
    input_body_sha256: str
    provider_body_sha256: str
    provider_profile_digest: str
    model: str
    effective_completion_limit: int
    _stamp: bytes = field(repr=False, compare=False)


def _private_file(path: Path) -> bytes:
    """Open an owner-only regular file without following symlinks."""
    if os.name != "posix" or not hasattr(os, "geteuid"):
        raise BrokerError(503, "broker_private_config_unavailable")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
    try:
        fd = os.open(path, flags)
        try:
            info = os.fstat(fd)
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                    or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1
                    or info.st_size > 16_384):
                raise BrokerError(503, "broker_private_config_unavailable")
            chunks = []
            remaining = 16_385
            while remaining:
                block = os.read(fd, min(remaining, 4096))
                if not block:
                    break
                chunks.append(block)
                remaining -= len(block)
            raw = b"".join(chunks)
            if len(raw) > 16_384:
                raise BrokerError(503, "broker_private_config_unavailable")
            return raw
        finally:
            os.close(fd)
    except BrokerError:
        raise
    except OSError:
        raise BrokerError(503, "broker_private_config_unavailable") from None


def load_config(path: Path) -> BrokerConfig:
    """Load all credentials and model allowlists from one mode-0600 JSON file."""
    try:
        raw = json.loads(_private_file(Path(path)).decode("utf-8"))
        required = {"apiKey", "clientToken", "model", "allowedModels"}
        if not isinstance(raw, dict) or not required <= set(raw) or set(raw) - required - {"thinkingDisabled"}:
            raise ValueError
        if type(raw.get("thinkingDisabled", False)) is not bool:
            raise ValueError
        api_key, token, model, allowed = (raw["apiKey"], raw["clientToken"], raw["model"], raw["allowedModels"])
        if (not isinstance(api_key, str) or len(api_key) < 20 or len(api_key) > 512
                or any(ord(c) < 33 or ord(c) > 126 for c in api_key)):
            raise ValueError
        if (not isinstance(token, str) or len(token) < 32 or len(token) > 512
                or any(ord(c) < 33 or ord(c) > 126 for c in token)):
            raise ValueError
        if (not isinstance(allowed, list) or not 1 <= len(allowed) <= 8
                or any(not isinstance(item, str) or not _MODEL.fullmatch(item) for item in allowed)
                or len(set(allowed)) != len(allowed) or model not in allowed):
            raise ValueError
        if not isinstance(model, str) or not _MODEL.fullmatch(model):
            raise ValueError
        return BrokerConfig(api_key, token, model, frozenset(allowed), thinking_disabled=raw.get("thinkingDisabled", False))
    except BrokerError:
        raise
    except (ValueError, TypeError, UnicodeError, KeyError):
        raise BrokerError(503, "broker_private_config_unavailable") from None


class _NoRedirect(HTTPRedirectHandler):
    """Refuse redirects so the API key cannot follow an upstream redirect."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _transport(payload: bytes, api_key: str, timeout: int, response_limit: int) -> bytes:
    request = Request(UPSTREAM, data=payload, method="POST", headers={
        "Authorization": "Bearer " + api_key,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "biogenius-model-broker/1",
    })
    # Disable process/site proxies; the only destination is the pinned HTTPS
    # endpoint. Redirects are also disabled to prevent credential forwarding.
    opener = build_opener(ProxyHandler({}), HTTPSHandler(), HTTPHandler(), _NoRedirect())
    try:
        with opener.open(request, timeout=timeout) as response:
            if response.status != 200:
                raise BrokerError(502, "broker_upstream_unavailable")
            raw = response.read(response_limit + 1)
            if len(raw) > response_limit:
                raise BrokerError(502, "broker_upstream_unavailable")
            return raw
    except BrokerError:
        raise
    except (HTTPError, URLError, TimeoutError, OSError, ValueError):
        # Do not propagate HTTPError body, URL, proxy details or diagnostics.
        raise BrokerError(502, "broker_upstream_unavailable") from None


class ModelBroker:
    def __init__(self, config: BrokerConfig,
                 transport: Callable[[bytes, str, int, int], bytes] = _transport):
        _validate_config(config)
        self.config = config
        self._transport = transport
        self._slots = threading.BoundedSemaphore(config.max_concurrency)
        self._lock = threading.Lock()
        self._requests = 0
        self._completion_tokens = 0
        profile_environment = dict(os.environ)
        try:
            validate_broker_profile(config.model, UPSTREAM, profile_environment)
            self._profile_temperature = broker_temperature(profile_environment)
        except (ValueError, TypeError):
            raise BrokerError(503, "broker_model_profile_mismatch") from None
        self._prepared_config = config
        self._prepare_key = secrets.token_bytes(32)
        profile = {'schema': 1, 'endpoint': UPSTREAM, 'model': config.model,
                   'thinkingDisabled': config.thinking_disabled,
                   'temperatureOverride': self._profile_temperature,
                   'maxRequestBytes': config.max_request_bytes,
                   'maxResponseBytes': config.max_response_bytes,
                   'maxCompletionTokens': config.max_completion_tokens}
        self.provider_profile_digest = hashlib.sha256(json.dumps(
            profile, sort_keys=True, separators=(',', ':'), ensure_ascii=True,
            allow_nan=False).encode('ascii')).hexdigest()

    def _prepared_stamp(self, request: PreparedModelRequest) -> bytes:
        metadata = [request.input_body_sha256, request.provider_body_sha256,
                    request.provider_profile_digest, request.model,
                    request.effective_completion_limit]
        return hmac.digest(self._prepare_key, json.dumps(metadata, separators=(',', ':'),
                          ensure_ascii=True, allow_nan=False).encode('ascii'), 'sha256')

    def prepare(self, body: bytes) -> PreparedModelRequest:
        """Preserve the legacy prepared envelope limits; no provider I/O."""
        return self._prepare_with_response_limit(body, PREPARED_MAX_RESPONSE_BYTES)

    def prepare_for_model_bridge(self, body: bytes) -> PreparedModelRequest:
        """Prepare for the separate guardian model bridge, without provider I/O.

        Larger responses are ledger facts, not permission to enlarge controller
        IPC offers. The bridge must settle/read back allowed responses and deny
        oversized delivery. This method never authorizes a provider send.
        """
        return self._prepare_with_response_limit(body, MODEL_BRIDGE_MAX_RESPONSE_BYTES)

    def _prepare_with_response_limit(self, body: bytes, response_limit: int) -> PreparedModelRequest:
        """Internal parser with a fixed entrypoint-specific response ceiling."""
        if type(body) is not bytes:
            raise BrokerError(400, 'broker_request_invalid')
        if self.config != self._prepared_config:
            raise BrokerError(503, 'broker_prepared_profile_changed')
        # Request envelopes retain their existing IPC cap. Only the explicit
        # model-bridge entrypoint accepts larger ledger-bound responses.
        if (self.config.max_request_bytes > PREPARED_MAX_REQUEST_BYTES
                or self.config.max_response_bytes > response_limit):
            raise BrokerError(503, 'broker_prepared_limits_invalid')
        if len(body) > self.config.max_request_bytes:
            raise BrokerError(413, 'broker_request_too_large')
        parsed = _parse_request(body, self.config, profile_temperature=self._profile_temperature)
        payload = parsed['payload']
        if len(payload) > self.config.max_request_bytes:
            raise BrokerError(413, 'broker_request_too_large')
        values = (payload, hashlib.sha256(body).hexdigest(), hashlib.sha256(payload).hexdigest(),
                  self.provider_profile_digest, self.config.model, parsed['max_tokens'])
        unsigned = PreparedModelRequest(*values, b'')
        return PreparedModelRequest(*values, self._prepared_stamp(unsigned))

    def validate_prepared(self, request: PreparedModelRequest) -> None:
        if (type(request) is not PreparedModelRequest or self.config != self._prepared_config
                or any(type(value) is not str or re.fullmatch('[0-9a-f]{64}',value) is None for value in
                       (request.input_body_sha256,request.provider_body_sha256,request.provider_profile_digest))
                or type(request.provider_bytes) is not bytes
                or len(request.provider_bytes) > self.config.max_request_bytes
                or hashlib.sha256(request.provider_bytes).hexdigest() != request.provider_body_sha256
                or request.model != self.config.model
                or request.provider_profile_digest != self.provider_profile_digest
                or type(request.effective_completion_limit) is not int
                or not 1 <= request.effective_completion_limit <= self.config.max_completion_tokens
                or type(request._stamp) is not bytes
                or not hmac.compare_digest(request._stamp, self._prepared_stamp(request))):
            raise BrokerError(403, 'broker_prepared_request_invalid')

    def complete_prepared(self, request: PreparedModelRequest) -> bytes:
        """Exact-byte seam, not v2 authorization: transport must be trusted/gated.

        The legacy default HTTP transport has no final-write authorization gate;
        v2 production wiring must not enable it merely by using this method.
        """
        self.validate_prepared(request)
        return self._complete_payload(request.provider_bytes, request.effective_completion_limit,
                                      exact_response_model=request.model)

    def complete(self, body: bytes) -> bytes:
        cfg = self.config
        if len(body) > cfg.max_request_bytes:
            raise BrokerError(413, "broker_request_too_large")
        request = _parse_request(body, cfg)
        return self._complete_payload(request['payload'], request['max_tokens'])

    def _complete_payload(self, payload: bytes, reserved: int, *, exact_response_model=None) -> bytes:
        cfg = self.config
        if not self._slots.acquire(blocking=False):
            raise BrokerError(429, "broker_busy")
        try:
            with self._lock:
                if self._requests >= cfg.max_requests or self._completion_tokens + reserved > cfg.max_total_completion_tokens:
                    raise BrokerError(429, "broker_budget_exhausted")
                self._requests += 1
                self._completion_tokens += reserved
            try:
                upstream = self._transport(payload, cfg.api_key, cfg.timeout_seconds, cfg.max_response_bytes)
                _validate_response(upstream, cfg)
                decoded = json.loads(upstream.decode("utf-8"))
                if exact_response_model is not None and decoded.get('model') != exact_response_model:
                    raise BrokerError(502, 'broker_upstream_model_mismatch')
                if _contains_secret(decoded, (cfg.api_key, cfg.client_token)):
                    raise BrokerError(502, "broker_upstream_unavailable")
                return upstream
            except Exception as error:
                # Budget reservations are intentionally not refunded after a
                # send attempt: a timeout can happen after provider billing.
                if isinstance(error, BrokerError):
                    raise
                raise BrokerError(502, "broker_upstream_unavailable") from None
        finally:
            self._slots.release()


def _validate_config(cfg: BrokerConfig) -> None:
    if not isinstance(cfg, BrokerConfig):
        raise BrokerError(503, "broker_configuration_invalid")
    if type(cfg.thinking_disabled) is not bool:
        raise BrokerError(503, "broker_configuration_invalid")
    try:
        validate_broker_profile(cfg.model, UPSTREAM)
    except (ValueError, TypeError):
        raise BrokerError(503, "broker_model_profile_mismatch") from None
    integer_limits = ((cfg.max_request_bytes, 1024, 262_144), (cfg.max_response_bytes, 1024, 4_194_304),
                      (cfg.max_messages, 1, 64), (cfg.max_message_chars, 1, 64_000),
                      (cfg.max_completion_tokens, 1, 8192), (cfg.max_total_completion_tokens, 1, 1_000_000),
                      (cfg.max_requests, 1, 10_000), (cfg.max_concurrency, 1, 32),
                      (cfg.timeout_seconds, 1, 180))
    if (not isinstance(cfg.allowed_models, frozenset) or not cfg.allowed_models
            or not isinstance(cfg.model, str) or not _MODEL.fullmatch(cfg.model)
            or any(not isinstance(model, str) or not _MODEL.fullmatch(model) for model in cfg.allowed_models)
            or cfg.model not in cfg.allowed_models
            or not isinstance(cfg.api_key, str) or not 20 <= len(cfg.api_key) <= 512
            or not isinstance(cfg.client_token, str) or not 32 <= len(cfg.client_token) <= 512
            or any(type(value) is not int or not low <= value <= high for value, low, high in integer_limits)
            or cfg.max_completion_tokens > cfg.max_total_completion_tokens):
        raise BrokerError(503, "broker_configuration_invalid")


_LIVE_PROFILE = object()


def _parse_request(body: bytes, cfg: BrokerConfig, *, profile_temperature=_LIVE_PROFILE) -> dict[str, Any]:
    try:
        value = json.loads(body.decode("utf-8"), object_pairs_hook=_unique_object)
    except (UnicodeError, ValueError):
        raise BrokerError(400, "broker_request_invalid") from None
    if not isinstance(value, dict) or set(value) - {"model", "messages", "max_tokens", "max_completion_tokens", "temperature", "top_p", "stream"}:
        raise BrokerError(400, "broker_request_invalid")
    if "max_tokens" in value and "max_completion_tokens" in value:
        raise BrokerError(400, "broker_request_invalid")
    model = value.get("model")
    messages = value.get("messages")
    if model != cfg.model or model not in cfg.allowed_models or not isinstance(messages, list) or not 1 <= len(messages) <= cfg.max_messages:
        raise BrokerError(400, "broker_request_invalid")
    total_chars = 0
    clean_messages = []
    for message in messages:
        if not isinstance(message, dict) or set(message) != {"role", "content"}:
            raise BrokerError(400, "broker_request_invalid")
        role, content = message["role"], message["content"]
        if role not in _ROLES or not isinstance(content, str) or not content:
            raise BrokerError(400, "broker_request_invalid")
        total_chars += len(content)
        if total_chars > cfg.max_message_chars:
            raise BrokerError(413, "broker_request_too_large")
        clean_messages.append({"role": role, "content": content})
    max_tokens = value.get("max_tokens", value.get("max_completion_tokens", min(cfg.max_completion_tokens, 2048)))
    if isinstance(max_tokens, bool) or not isinstance(max_tokens, int) or not 1 <= max_tokens <= cfg.max_completion_tokens:
        raise BrokerError(400, "broker_request_invalid")
    for field, low, high in (("temperature", 0.0, 2.0), ("top_p", 0.0, 1.0)):
        if field in value:
            item = value[field]
            if isinstance(item, bool) or not isinstance(item, (int, float)) or not low <= item <= high:
                raise BrokerError(400, "broker_request_invalid")
    if value.get("stream", False) is not False:
        raise BrokerError(400, "broker_request_invalid")
    result = {"model": cfg.model, "messages": clean_messages, "max_tokens": max_tokens, "stream": False}
    if cfg.thinking_disabled:
        result["thinking"] = {"type": "disabled"}
    for field in ("temperature", "top_p"):
        if field in value:
            result[field] = value[field]
    try:
        shared_temperature = broker_temperature() if profile_temperature is _LIVE_PROFILE else profile_temperature
        if shared_temperature is not None:
            result["temperature"] = shared_temperature
    except ValueError:
        raise BrokerError(503, "broker_model_profile_mismatch") from None
    # Only forward a newly serialized allowlisted object. Unknown caller keys
    # and duplicate JSON fields never reach the provider.
    return {"max_tokens": max_tokens, "payload": json.dumps(result, separators=(",", ":"), ensure_ascii=False).encode("utf-8")}


def _unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate_json_key")
        result[key] = value
    return result


def _validate_response(body: bytes, cfg: BrokerConfig) -> None:
    if not isinstance(body, bytes) or len(body) > cfg.max_response_bytes:
        raise BrokerError(502, "broker_upstream_unavailable")
    try:
        value = json.loads(body.decode("utf-8"), object_pairs_hook=_unique_object)
    except (UnicodeError, ValueError):
        raise BrokerError(502, "broker_upstream_unavailable") from None
    if (not isinstance(value, dict) or value.get("model") not in cfg.allowed_models
            or not isinstance(value.get("choices"), list) or not value["choices"]):
        raise BrokerError(502, "broker_upstream_unavailable")
    for choice in value["choices"]:
        message = choice.get("message") if isinstance(choice, dict) else None
        if (not isinstance(message, dict) or message.get("role") != "assistant"
                or not isinstance(message.get("content"), str)):
            raise BrokerError(502, "broker_upstream_unavailable")
    usage = value.get("usage")
    if usage is not None and (not isinstance(usage, dict) or any(
            isinstance(usage.get(field), bool) or not isinstance(usage.get(field), int) or usage[field] < 0
            for field in ("prompt_tokens", "completion_tokens", "total_tokens") if field in usage)):
        raise BrokerError(502, "broker_upstream_unavailable")


def _contains_secret(value: Any, secrets: tuple[str, ...]) -> bool:
    if isinstance(value, str):
        return any(secret in value for secret in secrets)
    if isinstance(value, dict):
        return any(_contains_secret(key, secrets) or _contains_secret(item, secrets) for key, item in value.items())
    if isinstance(value, list):
        return any(_contains_secret(item, secrets) for item in value)
    return False


class _BoundedHTTPServer(ThreadingHTTPServer):
    # Ownership cannot be released while a provider call is still executing.
    daemon_threads = False
    block_on_close = True
    allow_reuse_address = False

    def __init__(self, address: tuple[str, int], handler):
        if address[0] not in {"127.0.0.1", "::1"}:
            raise BrokerError(503, "broker_loopback_only")
        self._connection_slots = threading.BoundedSemaphore(16)
        super().__init__(address, handler)

    def get_request(self):
        sock, address = super().get_request()
        sock.settimeout(5)
        return sock, address

    def process_request(self, request, client_address):
        if not self._connection_slots.acquire(blocking=False):
            request.close()
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self._connection_slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._connection_slots.release()


class _Server(_BoundedHTTPServer):
    def __init__(self, address: tuple[str, int], broker: ModelBroker, ledgered_broker=None):
        if address[0] not in {"127.0.0.1", "::1"}:
            raise BrokerError(503, "broker_loopback_only")
        from ledgered_model_broker import LedgeredModelBroker
        from model_ledger import LedgerError
        if (not isinstance(ledgered_broker, LedgeredModelBroker)
                or ledgered_broker.broker is not broker):
            raise BrokerError(503, "broker_approval_unavailable")
        if ledgered_broker.prompt_validator is None:
            raise BrokerError(503, "broker_tokenizer_unavailable")
        try:
            self._ledger_lease = ledgered_broker.ledger.acquire_broker_lease()
        except LedgerError:
            raise BrokerError(503, "broker_ledger_unavailable") from None
        self.broker = broker
        self.ledgered_broker = ledgered_broker
        try:
            super().__init__(address, _Handler)
        except Exception:
            self._close_lease()
            raise

    def _close_lease(self):
        lease, self._ledger_lease = self._ledger_lease, None
        if lease is not None:
            lease.close()

    def server_close(self):
        try:
            super().server_close()
        finally:
            self._close_lease()

class _Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:
        # Request paths, headers and provider payloads may contain sensitive data.
        return

    def _reply(self, status: int, value: dict[str, str]) -> None:
        raw = json.dumps(value, separators=(",", ":")).encode()
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(raw)
        except OSError:
            pass
        self.close_connection = True

    def do_GET(self) -> None:
        self._reply(404, {"error": "broker_route_not_found"})

    def do_POST(self) -> None:
        if self.path != "/v1/chat/completions":
            self._reply(404, {"error": "broker_route_not_found"})
            return
        authorizations = self.headers.get_all("Authorization", [])
        if len(authorizations) != 1 or not authorizations[0].startswith("Bearer "):
            self._reply(401, {"error": "broker_unauthorized"})
            return
        capability = authorizations[0][7:]
        try:
            self.server.ledgered_broker.authorize(capability)
        except BrokerError as error:
            self._reply(error.status, {"error": error.code})
            return
        approval = self.server.ledgered_broker.approval
        if (self.headers.get_all("X-Biogenius-Run-Id", []) != [approval.run_id]
                or self.headers.get_all("X-Biogenius-Revision", []) != [approval.revision]):
            self._reply(403, {"error": "broker_run_scope_invalid"})
            return
        request_ids = self.headers.get_all("Idempotency-Key", [])
        if (len(request_ids) != 1 or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", request_ids[0])):
            self._reply(400, {"error": "broker_request_id_required"})
            return
        if self.headers.get("Transfer-Encoding") is not None:
            self._reply(400, {"error": "broker_request_invalid"})
            return
        lengths = self.headers.get_all("Content-Length", [])
        raw_length = lengths[0] if len(lengths) == 1 else None
        if raw_length is None or len(raw_length) > 9 or not raw_length.isascii() or not raw_length.isdecimal():
            self._reply(411, {"error": "broker_content_length_required"})
            return
        length = int(raw_length)
        if length > self.server.broker.config.max_request_bytes:
            self._reply(413, {"error": "broker_request_too_large"})
            return
        try:
            body = self.rfile.read(length)
            if len(body) != length:
                raise BrokerError(400, "broker_request_invalid")
            bound = self.server.ledgered_broker
            result = bound.complete_for_run(bound.approval.run_id, bound.approval.revision,
                                            request_ids[0], capability, body)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(result)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(result)
        except BrokerError as error:
            self._reply(error.status, {"error": error.code})
        except (OSError, socket.timeout):
            self._reply(400, {"error": "broker_request_invalid"})


def serve(config_path: Path, host: str = "127.0.0.1", port: int = 18790) -> None:
    """Serve requests. Config is loaded before binding and never logged."""
    broker = ModelBroker(load_config(config_path))
    server = _Server((host, port), broker)
    try:
        server.serve_forever(poll_interval=0.25)
    finally:
        server.server_close()


def main() -> int:
    import argparse
    parser = argparse.ArgumentParser(description="Loopback DeepSeek chat credential broker")
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18790)
    args = parser.parse_args()
    try:
        serve(args.config, args.host, args.port)
    except BrokerError as error:
        # Stable code only. Never display exception details or config values.
        print(error.code)
        return 2
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
