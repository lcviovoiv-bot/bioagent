#!/bin/bash
# Build the aarch64 GKL replacement libraries on a Tianhe node (g++ and the JDK headers are
# enough; there is no internet, so nothing is downloaded). Output: $OUT/libgkl_pairhmm.so and
# $OUT/libgkl_utils.so, loadable through USE_LIBRARY_PATH.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="${1:-$HERE/lib}"
JAVA_HOME_DIR="${JAVA_HOME:-}"
if [ -z "$JAVA_HOME_DIR" ]; then
  JAVA_BIN="$(readlink -f "$(command -v javac || command -v java)")"
  JAVA_HOME_DIR="$(dirname "$(dirname "$JAVA_BIN")")"
fi
[ -f "$JAVA_HOME_DIR/include/jni.h" ] || { echo "no jni.h under $JAVA_HOME_DIR (set JAVA_HOME to a JDK)" >&2; exit 2; }
mkdir -p "$OUT"
CXXFLAGS="-O3 -fPIC -shared -std=c++14 -fopenmp -ffp-contract=off -I$JAVA_HOME_DIR/include -I$JAVA_HOME_DIR/include/linux"
# -ffp-contract=off keeps a*b+c unfused so results stay within rounding of the Java reference.
g++ $CXXFLAGS -o "$OUT/libgkl_pairhmm.so" "$HERE/gkl_pairhmm.cpp"
# GATK loads the capability probe from a library of its own name, so the same objects serve both.
cp "$OUT/libgkl_pairhmm.so" "$OUT/libgkl_utils.so"
ls -la "$OUT"
