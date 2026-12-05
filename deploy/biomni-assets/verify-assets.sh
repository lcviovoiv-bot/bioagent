#!/usr/bin/env bash
# 资产校验入口（`ASSETS.lock.json#verifyCmd` 指向这里）。
#
# 为什么要有这一层 shell：ACCEPTANCE §3.3 要求 `verifyCmd` 的字符串形态固定为
#   bash deploy/biomni-assets/verify-assets.sh --require <placement> --id <id>
# 判据只做**字面**检查（`verifyCmd` 必须含这三个片段）。所以这里必须是一个真脚本，
# 不能拿 Python 模块路径凑字面——否则"校验命令可复跑"这句话是假的。
#
# 本脚本把参数原样交给 scripts/verify-biomni-assets.py，并保持它的退出码语义：
#   0 = 该条 ok / 1 = 缺失或哈希不符 / 3 = blocked 或 pending（未完成，非失败） / 2 = lock 不可读
#
# 用法：
#   bash deploy/biomni-assets/verify-assets.sh --require image                 # 镜像内全集
#   bash deploy/biomni-assets/verify-assets.sh --require volume                # 计算节点全集
#   bash deploy/biomni-assets/verify-assets.sh --require volume --id nnunet    # 单条
#   bash deploy/biomni-assets/verify-assets.sh --all --json-report /tmp/r.json
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PY="${PYTHON:-python3}"
if ! command -v "$PY" >/dev/null 2>&1; then
  PY=python
fi

exec "$PY" "$REPO_ROOT/scripts/verify-biomni-assets.py" "$@"
