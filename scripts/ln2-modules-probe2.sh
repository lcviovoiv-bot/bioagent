#!/bin/bash
# ln2 模块系统定位：以登录 shell 方式探测（module 在交互登录时可用）。
set +e
echo "=== 1. how is module initialized ==="
grep -rl "module" /etc/profile.d/ 2>/dev/null | head -10
ls /etc/profile.d/ 2>/dev/null | head -20
echo "--- bash.bashrc ---"
grep -n "module" /etc/bash.bashrc 2>/dev/null | head -10
echo "--- profile ---"
grep -n "module" /etc/profile 2>/dev/null | head -10

echo "=== 2. find module tooling ==="
find /vol8/appsoftware -maxdepth 5 \( -name "modulecmd*" -o -name "lmod" -o -name "Modules" -o -name "module" -type d \) 2>/dev/null | head -20
find /usr/share -maxdepth 4 -iname "*lmod*" -o -maxdepth 4 -iname "modules" -type d 2>/dev/null | head -10

echo "=== 3. login shell module avail (bio subset) ==="
bash -lc 'module avail 2>&1 | grep -iE "fastp|trimmomatic|hisat|featurecount|samtools|fastx|spliced|subread" | head' 2>&1

echo "=== 4. login shell module show HISAT2 ==="
bash -lc 'module show HISAT2/2.2.1 2>&1 | head -25' 2>&1

echo "=== 5. login shell module show featureCounts ==="
bash -lc 'module show featureCounts/2.0.3 2>&1 | head -20' 2>&1

echo "=== 6. login shell module show Samtools ==="
bash -lc 'module show Samtools/1.18 2>&1 | head -20' 2>&1

echo "=== 7. login shell module show Trimmomatic ==="
bash -lc 'module show Trimmomatic/0.39 2>&1 | head -20' 2>&1

echo "=== 8. fastp? ==="
bash -lc 'module avail 2>&1 | grep -i fastp; which fastp 2>&1' 2>&1

echo "=== DONE ==="
