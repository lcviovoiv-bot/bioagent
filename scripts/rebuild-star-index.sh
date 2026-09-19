#!/bin/bash
# Rebuild the tiny STAR reference index used by the ln2 end-to-end smoke test.
set -euo pipefail

STAR=/vol8/appsoftware/STAR/STAR-2.7.10b/source/bin/STAR
REF_DIR="${REF_DIR:-$HOME/zhisheng-test/ref}"

rm -rf "$REF_DIR/star_index" "$REF_DIR/_STARtmp"
"$STAR" --runMode genomeGenerate \
  --genomeDir "$REF_DIR/star_index" \
  --genomeFastaFiles "$REF_DIR/plentiCRISPR.fa" \
  --sjdbGTFfile "$REF_DIR/genes.gtf" \
  --sjdbOverhang 99 \
  --runThreadN 4 \
  --genomeSAindexNbases 5 \
  --genomeChrBinNbits 12

echo "STAR index rebuilt: $REF_DIR/star_index"
