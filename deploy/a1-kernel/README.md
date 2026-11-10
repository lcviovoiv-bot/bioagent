# A1 upstream kernel — deployment drafts (WP3, 2026-11-09)

**DRAFT ONLY. Nothing here was installed, enabled, restarted, or deployed.**
The branch only adds files under `deploy/a1-kernel/`; the running services were
not touched. Production still runs whatever unit/env it had before.

This directory formalises the prototype `a1-kernel-proto.service` (documented in
`docs/biomni-rebuild/a1-kernel-proto-deployment-20261105.md`) into a service
with an explicit lifecycle: restart policy, liveness check, log rotation and a
monitoring hook. Design rationale and the full config mapping are in
`docs/biomni-rebuild/A1-KERNEL-FORMALIZATION-20261109.md`.

| File | Purpose |
|---|---|
| `a1-kernel.service` | formal systemd unit (restart-always, hardening, writable state dir) |
| `a1-kernel.env.example` | `/etc/biomni-worker/a1-kernel.env` template, including the WP3 passthrough vars |
| `healthcheck-a1-kernel.sh` | HTTP healthcheck with no model calls (safe to run every minute) |
| `a1-kernel-healthcheck.service` / `.timer` | runs the healthcheck every minute; failures show in `systemctl --failed` |
| `logrotate-a1-kernel.conf` | only needed if the unit switches from journald to file logging |

Placeholders (`__APP_USER__`, `__A1_KERNEL_DIR__`, `__A1_KERNEL_DATA_DIR__`) must
be replaced with host values before install. On `biomni-a1` the prototype used
`/opt/biogenius/a1-kernel-prototype` and `/var/lib/biomni-kernel`; confirm both
on the host rather than assuming.

## Lifecycle

### Install (operator action, not done by this branch)

```bash
install -d -m 755 /opt/biogenius/a1-kernel        # __A1_KERNEL_DIR__
install -d -m 700 /var/lib/biomni-kernel          # __A1_KERNEL_DATA_DIR__
install -d -m 755 /opt/biogenius/a1-kernel/app
install -m 644 services/biomni-worker/a1_kernel_adapter.py \
              services/biomni-worker/a1_kernel_contract.py \
              services/biomni-worker/a1_kernel_server.py \
              /opt/biogenius/a1-kernel/app/
install -m 755 deploy/a1-kernel/healthcheck-a1-kernel.sh /opt/biogenius/a1-kernel/
install -m 644 deploy/a1-kernel/a1-kernel.service /etc/systemd/system/a1-kernel.service
install -m 644 deploy/a1-kernel/a1-kernel-healthcheck.service /etc/systemd/system/
install -m 644 deploy/a1-kernel/a1-kernel-healthcheck.timer /etc/systemd/system/
install -m 600 deploy/a1-kernel/a1-kernel.env.example /etc/biomni-worker/a1-kernel.env
# edit the env file (token, provider, executor) before starting
systemctl daemon-reload
systemctl enable --now a1-kernel.service
systemctl enable --now a1-kernel-healthcheck.timer
```

If the files were copied from a Windows checkout (core.autocrlf=true), strip CR
before installing the shell script — `bash`/systemd reject CRLF:

```bash
sed -i 's/\r$//' /opt/biogenius/a1-kernel/healthcheck-a1-kernel.sh
sed -i 's/\r$//' /etc/systemd/system/a1-kernel*.service /etc/systemd/system/a1-kernel-healthcheck.timer
```

The Python venv is the prototype's `--system-site-packages` venv; a pinned lock
is still a WP4 dependency (see the formalisation doc §5).

### Verify

```bash
systemctl status a1-kernel.service --no-pager
curl -fsS http://127.0.0.1:18796/healthz          # {"status":"ok","kernel":"upstream",...}
deploy/a1-kernel/healthcheck-a1-kernel.sh          # exit 0 + one JSON line
journalctl -u a1-kernel -n 50 --no-pager
```

### Restart policy

`Restart=always`, `RestartSec=5`, `StartLimitIntervalSec=300`,
`StartLimitBurst=5`. A crash loops at most five times in five minutes and then
stays failed for an operator. Turns are held in an in-memory `TurnStore`, so a
restart loses in-flight/persisted turns; the TS transport surfaces that as a
stream error and the user retries the turn (no silent partial answer).

### Stop / rollback

```bash
systemctl disable --now a1-kernel-healthcheck.timer
systemctl disable --now a1-kernel.service
# the Next.js side rolls back independently: set BIOGENIUS_A1_KERNEL=off
# (0 or false also opt out; leaving it unset selects the kernel) in
# /opt/biogenius/biogenius.env and restart biogenius.service. The kernel unit may
# stay installed and stopped; it is not called when the flag is off.
```

### Log rotation

Default is journald (`StandardOutput=journal`, `SyslogIdentifier=a1-kernel`).
Tune `/etc/systemd/journald.conf` (`SystemMaxUse`, `MaxRetentionSec`). The
shipped `logrotate-a1-kernel.conf` is only for an operator who deliberately
switches the unit to `StandardOutput=append:/var/log/a1-kernel/a1-kernel.log`;
it uses `copytruncate` because systemd keeps the fd open. Server access lines are
`kernel-a1 "POST /v1/chat/a1/kernel/turn HTTP/1.1" 200 -` — method/path/status
only; bodies, prompts and generated code are never logged.

### Monitoring hook

- `a1-kernel-healthcheck.timer` runs the check every minute. Healthy output is
  one JSON line; unhealthy exits 1 and leaves `a1-kernel-healthcheck.service`
  failed, which is the alertable state (`systemctl is-failed`).
- Suggested external alerts: `a1-kernel-healthcheck.service` failed for >2
  consecutive runs; `a1-kernel.service` not `active`; process RSS > 80% of
  `MemoryMax`; journal line `"status": "listening"` absent after a restart (the
  server prints it once with the resolved `agentOptions`, never secrets).
- The healthcheck never creates a turn: it uses `/healthz`, an authenticated
  lookup of an unknown turn id (404) and an unauthenticated lookup (401), so it
  costs no model tokens.

### SSE / proxy notes

The turn POST is one long-lived SSE response (`text/event-stream`). The nginx
location must disable buffering (`proxy_buffering off;` or rely on the
`X-Accel-Buffering: no` header the server sets) and use a read timeout longer
than the turn deadline (client sends `BIOGENIUS_A1_KERNEL_TIMEOUT_MS`, default
900 s; server caps a turn at 3600 s). Keep the listener loopback-only; nginx is
the only inbound path.

## Deliberate non-goals in this draft

- No TLS/nginx/cert work (rollout decision, not WP3).
- No horizontal scaling: `TurnStore` is per-process memory, so a second replica
  cannot serve `GET /turn/{id}` for a turn created by the first.
- No log shipping, metrics endpoint or alerting backend; the healthcheck and
  journald identifiers are the hooks those systems attach to.
