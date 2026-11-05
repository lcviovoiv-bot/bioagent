"""Trusted broker-side issuance, not an HTTP registration endpoint.

Write the random capability/immutable approval to a private durable record before
registering it in SQLite. Retrying after a crash reuses the original capability;
it never creates a new approval, rate or budget for an existing run. Only the
returned client configuration may be handed to its trusted controller, never
the ledger directory, issuance records or provider config.
"""
from __future__ import annotations

from dataclasses import asdict
import json
import os
from pathlib import Path
import re
import secrets
import stat

from a1_control_adapter import BrokerClientConfig, A1ControlError
from scoped_model_client import ScopedModelClient, _unique
from model_broker import _private_file, BrokerError
from model_ledger import ModelLedger, Approval, RateCard, LedgerError, _validate_approval


def _private_directory(path: Path):
    info = path.lstat()
    if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid()
            or stat.S_IMODE(info.st_mode) != 0o700):
        raise A1ControlError('a1_broker_issuance_unavailable')


def _write_record(path: Path, value: dict):
    """Create only; incomplete writes are retained for fail-closed inspection."""
    raw = json.dumps(value, sort_keys=True, separators=(',', ':')).encode('utf-8')
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    try:
        with os.fdopen(fd, 'wb') as handle:
            handle.write(raw)
            handle.flush()
            os.fsync(handle.fileno())
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    except BaseException:
        # Never replace a partially written record with a fresh capability.
        raise


def issue_run_client(ledger: ModelLedger, approval: Approval, rate: RateCard,
                     base_url: str) -> BrokerClientConfig:
    if os.name != 'posix':
        raise A1ControlError('a1_broker_issuance_unavailable')
    try:
        _validate_approval(approval, rate)
        if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,127}', approval.run_id):
            raise ValueError
        directory = ledger.path.parent / 'issued'
        try:
            directory.mkdir(mode=0o700)
        except FileExistsError:
            pass
        _private_directory(directory)
        path = directory / (approval.run_id + '.json')
        expected = {'approval': asdict(approval), 'rate': asdict(rate), 'baseUrl': base_url}
        value = {**expected, 'capability': secrets.token_urlsafe(48)}
        # Validate destination/identity before persisting or registering anything.
        ScopedModelClient(BrokerClientConfig(base_url, value['capability'], approval.model,
                                             approval.run_id, approval.revision, approval.approved_input_hash))
        try:
            _write_record(path, value)
        except FileExistsError:
            pass
        value = json.loads(_private_file(path).decode('utf-8'), object_pairs_hook=_unique)
        if (not isinstance(value, dict) or set(value) != set(expected) | {'capability'}
                or any(value[key] != item for key, item in expected.items())):
            raise A1ControlError('a1_broker_issuance_scope_invalid')
        client = BrokerClientConfig(base_url, value['capability'], approval.model,
                                    approval.run_id, approval.revision, approval.approved_input_hash)
        ScopedModelClient(client)
        try:
            ledger.register_approval(approval, rate, capability=client.token)
        except LedgerError as error:
            if error.code != 'ledger_approval_immutable':
                raise
            if ledger.authorized_approval(approval.run_id, approval.revision, client.token) != approval or ledger.authorized_rate(
                    approval.run_id, approval.revision, client.token) != rate:
                raise A1ControlError('a1_broker_issuance_scope_invalid') from None
        return client
    except A1ControlError:
        raise
    except (OSError, ValueError, TypeError, KeyError, LedgerError, BrokerError):
        raise A1ControlError('a1_broker_issuance_unavailable') from None


def store_controller_client(path: Path, client: BrokerClientConfig,
                            expected_scope: tuple[str, str, str]) -> None:
    """Run as the controller account after an authenticated trusted handoff.

    No cross-account chown/access expansion is performed here. A secure broker
    registration channel must supply this value; this helper is not that channel.
    """
    from a1_control_adapter import load_broker_client_config
    try:
        if os.name != 'posix' or expected_scope != (client.run_id, client.revision, client.approved_input_hash):
            raise A1ControlError('a1_broker_run_scope_invalid')
        ScopedModelClient(client)
        _private_directory(path.parent)
        value = {'baseUrl': client.base_url, 'token': client.token, 'model': client.model,
                 'runId': client.run_id, 'revision': client.revision, 'approvedInputHash': client.approved_input_hash}
        try:
            _write_record(path, value)
        except FileExistsError:
            pass
        if load_broker_client_config(path) != client:
            raise A1ControlError('a1_broker_issuance_scope_invalid')
    except A1ControlError:
        raise
    except (OSError, ValueError, TypeError):
        raise A1ControlError('a1_broker_issuance_unavailable') from None
