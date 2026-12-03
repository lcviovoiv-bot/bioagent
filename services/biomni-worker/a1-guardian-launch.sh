#!/bin/bash
# A1 guardian entrypoint (systemd ExecStart).
#
# Holder rotation: a committed close leaves journal.sqlite3.clean behind, so
# this start archives that holder's journal and begins with fresh storage.
# A crash or an uncertain close leaves no marker, so an unresolved holder is
# reconciled from its journal instead of being forgotten.
set -euo pipefail
STATE=/var/lib/a1-guardian
MARKER=$STATE/journal.sqlite3.clean
if [ -f "$MARKER" ]; then
  rm -f "$MARKER"
  if [ -f "$STATE/journal.sqlite3" ]; then
    mv "$STATE/journal.sqlite3" "$STATE/journal.sqlite3.holder-$(date -u +%Y%m%dT%H%M%SZ)"
  fi
fi
CAP=/run/a1-guardian/controller-capability.json
rm -f "$CAP"
exec 3> >(umask 0137; cat > "$CAP")
exec /usr/bin/python3 -I /opt/a1-guardian/a1_guardian_launcher.py \
  --config /etc/a1-guardian/config.json --controller-capability-fd 3
