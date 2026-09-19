#!/bin/bash
# ln2 模块系统探测：确认生物信息模块路径、依赖、fastp 有无、参考基因组。
set +e
echo "=== 1. module system file ==="
ls /etc/profile.d/modules.sh 2>/dev/null && echo "modules.sh exists"
ls /vol8/appsoftware/modulefiles 2>/dev/null
echo "MODULEPATH candidates:"
echo "$MODULEPATH"

echo "=== 2. load module and check HISAT2 ==="
source /etc/profile.d/modules.sh 2>/dev/null
module avail 2>&1 | grep -iE "fastp|trimmomatic|hisat|featurecount|samtools|fastx" | head -20

echo "=== 3. module show HISAT2 ==="
module show HISAT2/2.2.1 2>&1 | head -30

echo "=== 4. module show featureCounts ==="
module show featureCounts/2.0.3 2>&1 | head -25

echo "=== 5. module show Samtools ==="
module show Samtools/1.18 2>&1 | head -25

echo "=== 6. module show Trimmomatic ==="
module show Trimmomatic/0.39 2>&1 | head -25

echo "=== 7. is fastp anywhere? ==="
find /vol8/appsoftware /usr /opt -maxdepth 8 -name "fastp" -type f 2>/dev/null | head -5
module avail 2>&1 | grep -i fastp

echo "=== 8. reference genomes under appsoftware ==="
find /vol8/appsoftware -maxdepth 10 \( -name "*.ht2" -o -name "genes.gtf" -o -name "*.fa.gz" -o -name "*.fasta" \) 2>/dev/null | head -30

echo "=== 9. load and verify binaries run ==="
module load HISAT2/2.2.1 featureCounts/2.0.3 Samtools/1.18 2>&1
which hisat2 featureCounts samtools 2>&1
hisat2 --version 2>&1 | head -2
featureCounts -v 2>&1 | head -2
samtools --version 2>&1 | head -2

echo "=== 10. java for trimmomatic ==="
module avail 2>&1 | grep -iE "java|jdk" | head -5
which java 2>&1

echo "=== DONE ==="
