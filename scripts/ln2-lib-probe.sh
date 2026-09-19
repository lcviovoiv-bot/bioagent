#!/bin/bash
# 探测 samtools/featureCounts 的共享库依赖，确定 LD_LIBRARY_PATH 修复方案。
set +e
echo "=== 1. libcurl locations on login node ==="
ldconfig -p 2>/dev/null | grep -i libcurl | head -5
find /usr/lib /lib /vol8/appsoftware -maxdepth 4 -name "libcurl.so*" 2>/dev/null | head -10

echo "=== 2. ldd samtools 1.18 ==="
ldd /vol8/appsoftware/samtools-1.18/samtools/bin/samtools 2>&1 | grep -E "not found|curl|libcrypto|libdeflate" | head -10

echo "=== 3. ldd featureCounts ==="
ldd /vol8/appsoftware/featureCounts/subread-2.0.3-source/bin/featureCounts 2>&1 | grep -E "not found" | head -10

echo "=== 4. ldd STAR ==="
ldd /vol8/appsoftware/STAR/STAR-2.7.10b/source/bin/STAR 2>&1 | grep -E "not found" | head -10

echo "=== 5. curl lib version in common dirs ==="
ls -la /usr/lib/aarch64-linux-gnu/libcurl* 2>/dev/null | head
ls -la /usr/lib/x86_64-linux-gnu/libcurl* 2>/dev/null | head

echo "=== 6. samtools module show 1.16 vs 1.18 ==="
bash -lc 'module show Samtools/1.16 2>&1 | grep -E "prepend|LD_LIBRARY" | head -5' 2>&1

echo "=== DONE ==="
