"""Offline, fixed-fixture Docker CLI engine. Not an A1 production engine.

The operator must independently review the local Docker daemon and image. This
engine is not a lease fence or proof of isolation. It never pulls an image and
accepts no worker-provided command, mount, endpoint, or Docker arguments.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re

import subprocess
import tempfile

IMAGE = 'python@sha256:d50fb7611f86d04a3b0471b46d7557818d88983fc3136726336b2a4c657aa30b'
DIGEST = IMAGE.split('@', 1)[1]
COMMAND = ('-I', '-c', "print('guardian-offline-fixture')")
EXPECTED_ENV = ['PATH=/usr/local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', 'LANG=C.UTF-8', 'GPG_KEY=7169605F62C751356D054A26A821E680E5FA6305', 'PYTHON_VERSION=3.12.13', 'PYTHON_SHA256=c08bc65a81971c1dd5783182826503369466c7e67374d1646519adf05207b684']

class FixtureEngineError(Exception):
    pass

class FixtureDockerEngine:
    """Single-use fixed local engine. CLI calls have bounded timeouts."""
    def __init__(self):
        self._docker = r'C:\Program Files\Docker\Docker\resources\bin\docker.exe'
        if os.name != 'nt' or not Path(self._docker).is_file():
            raise FixtureEngineError('docker_cli_unavailable')
        self._endpoint = 'npipe:////./pipe/dockerDesktopLinuxEngine'
        self._config = tempfile.TemporaryDirectory(prefix='a1-docker-config-')
        self._env = {k: os.environ[k] for k in ('PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP') if k in os.environ}
        self._env['DOCKER_CONFIG'] = self._config.name
        self._verified = None
        self.created_id = None
        info = self._inspect_command('info', '--format', '{{json .}}')
        if info.get('OperatingSystem') != 'Docker Desktop' or info.get('OSType') != 'linux' or not isinstance(info.get('ID'), str) or not info['ID']:
            raise FixtureEngineError('desktop_linux_required')
        self.daemon_id = hashlib.sha256(info['ID'].encode('utf-8')).hexdigest()
        image = self._inspect_command('image', 'inspect', IMAGE)
        if not isinstance(image, list) or len(image) != 1:
            raise FixtureEngineError('image_not_cached')
        image = image[0]
        if (IMAGE not in (image.get('RepoDigests') or []) or not re.fullmatch(r'sha256:[0-9a-f]{64}', image.get('Id', ''))
                or (image.get('Config') or {}).get('Volumes')
                or (image.get('Config') or {}).get('Env') != EXPECTED_ENV):
            raise FixtureEngineError('image_invalid')
        self._image_id = image['Id']

    def close(self):
        self._config.cleanup()

    def _run(self, *args):
        try:
            return subprocess.run([self._docker, '--host', self._endpoint, *args], env=self._env,
                                  stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                  timeout=8, check=True, text=True).stdout.strip()
        except (OSError, subprocess.SubprocessError) as exc:
            raise FixtureEngineError('docker_command_unknown') from exc

    def _inspect_command(self, *args):
        try:
            return json.loads(self._run(*args))
        except (ValueError, TypeError) as exc:
            raise FixtureEngineError('docker_response_invalid') from exc

    @staticmethod
    def _check_identity(identity):
        if (identity.image_id != DIGEST or not re.fullmatch(r'[0-9a-f]{64}', identity.owner)
                or not re.fullmatch(r'bioagent-a1-[0-9a-f]{32}', identity.name)):
            raise FixtureEngineError('identity_invalid')

    def create(self, identity):
        self._check_identity(identity)
        result = self._run('create', '--pull', 'never', '--name', identity.name,
            '--label', 'a1.fixture.owner=' + identity.owner,
            '--label', 'a1.fixture.image=' + DIGEST,
            '--network', 'none', '--read-only', '--no-healthcheck', '--user', '65534:65534',
            '--memory', '128m', '--cpus', '0.5', '--pids-limit', '32',
            '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
            '--entrypoint', '/usr/local/bin/python', IMAGE, *COMMAND)
        if not re.fullmatch(r'[0-9a-f]{64}', result):
            raise FixtureEngineError('container_id_unknown')
        self.created_id = result
        return result

    def _inspect_container(self, cid):
        if not isinstance(cid, str) or not re.fullmatch(r'[0-9a-f]{64}', cid):
            raise FixtureEngineError('container_id_invalid')
        rows = self._inspect_command('container', 'inspect', cid)
        if not isinstance(rows, list) or len(rows) != 1 or rows[0].get('Id') != cid:
            raise FixtureEngineError('container_unknown')
        return rows[0]

    def _owned(self, identity, obj, cid):
        labels = (obj.get('Config') or {}).get('Labels') or {}
        return (obj.get('Id') == cid and obj.get('Name') == '/' + identity.name
                and obj.get('Image') == self._image_id
                and (obj.get('Config') or {}).get('Image') == IMAGE
                and labels.get('a1.fixture.owner') == identity.owner
                and labels.get('a1.fixture.image') == DIGEST)

    def verify(self, identity, cid):
        self._check_identity(identity)
        obj = self._inspect_container(cid); host = obj.get('HostConfig') or {}; config = obj.get('Config') or {}
        if (not self._owned(identity, obj, cid) or host.get('NetworkMode') != 'none'
            or host.get('ReadonlyRootfs') is not True or config.get('User') != '65534:65534'
            or host.get('Privileged') is not False or host.get('Memory') != 134217728
            or host.get('NanoCpus') != 500000000 or host.get('PidsLimit') != 32
            or 'ALL' not in (host.get('CapDrop') or []) or host.get('CapAdd')
            or not any(x in ('no-new-privileges', 'no-new-privileges:true') for x in (host.get('SecurityOpt') or []))
            or host.get('Binds') or host.get('Devices') or obj.get('Mounts')
            or config.get('Env') != EXPECTED_ENV or (config.get('Healthcheck') or {}).get('Test') != ['NONE']
            or config.get('Entrypoint') != ['/usr/local/bin/python'] or config.get('Cmd') != list(COMMAND)
            or (obj.get('State') or {}).get('Running') is not False):
            raise FixtureEngineError('container_policy_mismatch')
        self._verified = (identity, cid)
        return True

    def start(self, identity, cid):
        if self._verified != (identity, cid):
            raise FixtureEngineError('container_not_verified')
        self._verified = None
        self._run('start', cid)

    def remove_owned(self, identity, cid):
        """Only remove the exact observed ID after checking ownership and image."""
        self._check_identity(identity)
        obj = self._inspect_container(cid)
        if not self._owned(identity, obj, cid):
            raise FixtureEngineError('cleanup_identity_mismatch')
        if (obj.get('State') or {}).get('Running') is True:
            self._run('stop', '--time', '1', cid)
        self._run('rm', cid)


