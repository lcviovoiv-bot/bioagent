#!/bin/bash
# 全量复制 samtools/featureCounts 依赖库到用户可写目录，并提交计算节点验证作业。
set -euo pipefail
LIBS="$HOME/zhisheng-test/libs"
mkdir -p "$LIBS"

collect() {
  local bin="$1"
  ldd "$bin" 2>/dev/null | awk '{for(i=1;i<=NF;i++) if ($i ~ /^\//) print $i}'
}

rm -rf "$LIBS"
mkdir -p "$LIBS"
for bin in \
  /vol8/appsoftware/samtools-1.18/samtools/bin/samtools \
  /vol8/appsoftware/featureCounts/subread-2.0.3-source/bin/featureCounts; do
  while read -r fullpath; do
    [ -z "$fullpath" ] && continue
    base=$(basename "$fullpath")
    cp -aL "$fullpath" "$LIBS/$base" 2>/dev/null || true
  done <<< "$(collect "$bin")"
done

echo "=== copied libs (count: $(ls "$LIBS" | wc -l)) ==="
ls "$LIBS" | head -40

# 提交一个计算节点验证作业：在 LD_LIBRARY_PATH 下运行 samtools + featureCounts
cat > ~/zhisheng-test/libs/verify_compute.sh <<'EOF'
#!/bin/bash
#SBATCH -p ft_test
#SBATCH -N 1
#SBATCH -n 1
#SBATCH --time=00:05:00
#SBATCH -o verify_compute_%j.out
#SBATCH -e verify_compute_%j.err
export LD_LIBRARY_PATH=$HOME/zhisheng-test/libs
echo "host=$(hostname)"
/vol8/appsoftware/samtools-1.18/samtools/bin/samtools --version | head -1
/vol8/appsoftware/featureCounts/subread-2.0.3-source/bin/featureCounts -v 2>&1 | head -1
/vol8/appsoftware/STAR/STAR-2.7.10b/source/bin/STAR --version 2>&1 | head -1
echo VERIFY-DONE
EOF
echo "=== submit verify job ==="
cd ~/zhisheng-test/libs
yhbatch -N 1 -n 1 -p ft_test --job-name zs-verify verify_compute.sh
