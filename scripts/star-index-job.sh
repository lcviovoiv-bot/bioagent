#!/bin/bash
#SBATCH -p ft_test
#SBATCH -N 1
#SBATCH -n 4
#SBATCH --time=00:10:00
#SBATCH -o star_index_%j.out
#SBATCH -e star_index_%j.err

set -euo pipefail

STAR=/vol8/appsoftware/STAR/STAR-2.7.10b/source/bin/STAR
REF=/vol8/home/hnyy_lc/zhisheng-test/ref

echo "=== STAR genomeGenerate start $(date) on $(hostname) ==="
"$STAR" --runMode genomeGenerate \
  --genomeDir "$REF/star_index" \
  --genomeFastaFiles "$REF/plentiCRISPR.fa" \
  --sjdbGTFfile "$REF/genes.gtf" \
  --sjdbOverhang 99 \
  --runThreadN 4 \
  --genomeSAindexNbases 7
echo "=== index done $(date) ==="
ls -la "$REF/star_index" | head
