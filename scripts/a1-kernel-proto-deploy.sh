#!/usr/bin/env bash
# Deploy the flag-gated A1 upstream-kernel prototype as a TEMPORARY delegated
# systemd unit on the A1 worker host (biomni-a1). Prototype only; production
# stays default-off and no production unit/env is modified.
#
# Run as root on biomni-a1 with a bundle directory that contains:
#   a1_kernel_adapter.py a1_kernel_contract.py a1_kernel_server.py
#   a1_kernel_proto.service a1_kernel_proto_responses.example.json
#
#   scp services/biomni-worker/a1_kernel_{adapter,contract,server}.py \
#       services/biomni-worker/a1_kernel_proto.service \
#       services/biomni-worker/a1_kernel_proto_responses.example.json \
#       biomni-a1:/tmp/a1k-bundle/
#   scp scripts/a1-kernel-proto-deploy.sh biomni-a1:/tmp/
#   ssh biomni-a1 'sudo bash /tmp/a1-kernel-proto-deploy.sh /tmp/a1k-bundle'
#
# Idempotent: re-running re-installs the files and restarts the unit; an
# existing token in /etc/biomni-worker/a1-kernel-proto.env is kept.
set -euo pipefail

BUNDLE="${1:-}"
BASE=/opt/biogenius/a1-kernel-prototype
APP="$BASE/app"
ENV_FILE=/etc/biomni-worker/a1-kernel-proto.env
UNIT_FILE=/etc/systemd/system/a1-kernel-proto.service
PORT="${BIOMNI_A1_KERNEL_PORT:-18796}"
UPSTREAM_ROOT="${BIOGENIUS_A1_KERNEL_UPSTREAM_ROOT:-/opt/biogenius/app/upstream/biomni}"
CONDA_PY="${BIOMNI_A1_KERNEL_CONDA_PYTHON:-/home/ubuntu/miniconda3/envs/biomni_e1/bin/python3.11}"

if [[ "$(id -u)" -ne 0 ]]; then echo "run as root (sudo)" >&2; exit 2; fi
if [[ -z "$BUNDLE" || ! -d "$BUNDLE" ]]; then echo "usage: $0 <bundle-dir>" >&2; exit 2; fi
for f in a1_kernel_adapter.py a1_kernel_contract.py a1_kernel_server.py a1_kernel_proto.service a1_kernel_proto_responses.example.json; do
  [[ -f "$BUNDLE/$f" ]] || { echo "missing bundle file: $f" >&2; exit 2; }
done
[[ -f "$UPSTREAM_ROOT/biomni/agent/a1.py" ]] || { echo "pinned upstream A1 missing under $UPSTREAM_ROOT" >&2; exit 2; }

echo "[1/5] install prototype files under $BASE"
install -d -m 755 "$BASE" "$APP"
install -m 644 "$BUNDLE/a1_kernel_adapter.py" "$BUNDLE/a1_kernel_contract.py" "$BUNDLE/a1_kernel_server.py" "$APP/"
install -m 644 "$BUNDLE/a1_kernel_proto_responses.example.json" "$BASE/responses.json"

echo "[2/5] prototype venv (system-site-packages from biomni_e1)"
if [[ ! -x "$BASE/venv/bin/python" ]]; then
  "$CONDA_PY" -m venv --system-site-packages "$BASE/venv"
fi
"$BASE/venv/bin/python" - <<'PY'
import langgraph, langchain_openai, pandas, requests, tqdm  # noqa: F401
print("venv deps ok")
PY

echo "[3/5] environment file $ENV_FILE"
if [[ ! -f "$ENV_FILE" ]]; then
  TOKEN="$(openssl rand -hex 24)"
  umask 077
  cat > "$ENV_FILE" <<EOF
BIOGENIUS_A1_KERNEL=upstream
BIOGENIUS_A1_KERNEL_UPSTREAM_ROOT=$UPSTREAM_ROOT
BIOGENIUS_A1_KERNEL_EXECUTOR=subprocess
BIOGENIUS_A1_KERNEL_RESPONSES_FILE=$BASE/responses.json
BIOMNI_A1_KERNEL_TOKEN=$TOKEN
BIOMNI_A1_KERNEL_HOST=127.0.0.1
BIOMNI_A1_KERNEL_PORT=$PORT
BIOMNI_A1_KERNEL_TIMEOUT_SECONDS=600
BIOMNI_A1_KERNEL_MAX_TURNS=64
BIOMNI_A1_KERNEL_MAX_ACTIVE=4
PYTHONIOENCODING=utf-8
EOF
  chmod 600 "$ENV_FILE"
  chown root:root "$ENV_FILE"
  echo "generated a new bearer token in $ENV_FILE (root-only)"
else
  echo "keeping existing $ENV_FILE"
fi

echo "[4/5] temporary delegated unit (installed, NOT enabled at boot)"
install -m 644 "$BUNDLE/a1_kernel_proto.service" "$UNIT_FILE"
systemctl daemon-reload
systemctl restart a1-kernel-proto.service

echo "[5/5] verify"
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then break; fi
  sleep 1
done
curl -fsS "http://127.0.0.1:$PORT/healthz"; echo
systemctl show a1-kernel-proto.service -p ActiveState -p SubState -p MainPID -p Delegate -p User -p ControlGroup
echo "enabled_state=$(systemctl is-enabled a1-kernel-proto.service 2>&1)"
echo "token file: $ENV_FILE (sudo cat to read; never commit)"
