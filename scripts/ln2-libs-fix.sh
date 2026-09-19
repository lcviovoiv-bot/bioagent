#!/bin/bash
# 递归补齐计算节点缺失的共享库到用户可写目录，供 LD_LIBRARY_PATH 使用。
set -eu
LIBS="$HOME/zhisheng-test/libs"
mkdir -p "$LIBS"
BINS=(
  /vol8/appsoftware/samtools-1.18/samtools/bin/samtools
  /vol8/appsoftware/featureCounts/subread-2.0.3-source/bin/featureCounts
)
for bin in "${BINS[@]}"; do
  echo "=== deps for $(basename "$bin") ==="
  for i in $(seq 1 6); do
    missing=$(LD_LIBRARY_PATH="$LIBS" ldd "$bin" 2>/dev/null | awk '/not found/ {print $1}' | sort -u)
    if [ -z "$missing" ]; then echo "  all resolved after $((i-1)) passes"; break; fi
    for lib in $missing; do
      found=$(find /lib /usr/lib -name "$lib" 2>/dev/null | head -1 || true)
      if [ -n "$found" ]; then
        cp -a "$found" "$LIBS/" 2>/dev/null || true
        echo "  copied $found"
      else
        echo "  !! no source for $lib"
      fi
    done
  done
  echo "  final missing: $(LD_LIBRARY_PATH="$LIBS" ldd "$bin" 2>/dev/null | grep -c 'not found' || true)"
done
echo "=== verify ==="
LD_LIBRARY_PATH="$LIBS" /vol8/appsoftware/samtools-1.18/samtools/bin/samtools --version 2>&1 | head -2
LD_LIBRARY_PATH="$LIBS" /vol8/appsoftware/featureCounts/subread-2.0.3-source/bin/featureCounts -v 2>&1 | head -1
echo "libs count: $(ls "$LIBS" | wc -l)"
