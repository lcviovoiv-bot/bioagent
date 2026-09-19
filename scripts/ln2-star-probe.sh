#!/bin/bash
# 确认 STAR 与其他可能比对器是否真实可用。
set +e
echo "=== 1. STAR dirs ==="
find /vol8/appsoftware -maxdepth 3 -iname "*star*" 2>/dev/null | head -10
ls -la /vol8/appsoftware/STAR* 2>/dev/null | head -20

echo "=== 2. STAR binary version ==="
for p in /vol8/appsoftware/STAR*/bin/STAR /vol8/appsoftware/STAR*/STAR; do
  if [ -x "$p" ]; then echo "FOUND $p"; "$p" --version 2>&1 | head -2; fi
done

echo "=== 3. module show STAR ==="
bash -lc 'module show STAR/2.7.10b 2>&1 | grep -E "prepend|PATH" | head -5' 2>&1

echo "=== 4. bowtie2 / bwa real? ==="
for b in bowtie2 bwa minimap2; do
  p=$(bash -lc "module load $b 2>/dev/null; command -v $b" 2>&1 | tail -1)
  echo "$b -> $p"
done

echo "=== DONE ==="
