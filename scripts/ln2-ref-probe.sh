#!/bin/bash
# ln2 参考基因组与工具可用性最终探测。
set +e
echo "=== 1. /vol8/appsoftware top dirs ==="
ls /vol8/appsoftware 2>/dev/null | head -80

echo "=== 2. search reference genomes wide across /vol8 ==="
find /vol8 -maxdepth 8 \( -name "*.ht2" -o -name "genes.gtf" -o -name "*.gtf.gz" -o -name "genome.fa" -o -name "*.fa.gz" \) 2>/dev/null | head -30

echo "=== 3. hisat2 dir ==="
ls -la /vol8/appsoftware/hisat2-2.2.1 2>/dev/null | head -20
/vol8/appsoftware/hisat2-2.2.1/hisat2 --version 2>&1 | head -3

echo "=== 4. featureCounts binary ==="
ls -la /vol8/appsoftware/featureCounts/subread-2.0.3-source/bin 2>/dev/null | head
/vol8/appsoftware/featureCounts/subread-2.0.3-source/bin/featureCounts -v 2>&1 | head -2

echo "=== 5. samtools ==="
ls /vol8/appsoftware/samtools-1.18/samtools/bin 2>/dev/null | head
/vol8/appsoftware/samtools-1.18/samtools/bin/samtools --version 2>&1 | head -2

echo "=== 6. Trimmomatic jar ==="
ls -la /vol8/appsoftware/Trimmomatic/Trimmomatic-0.39 2>/dev/null | head
find /vol8/appsoftware/Trimmomatic -name "*.jar" 2>/dev/null | head -5

echo "=== 7. any shareable reference data dirs ==="
find /vol8 -maxdepth 4 -type d \( -iname "*reference*" -o -iname "*genome*" -o -iname "*refdata*" -o -iname "*biodata*" -o -iname "*index*" \) 2>/dev/null | head -20

echo "=== DONE ==="
