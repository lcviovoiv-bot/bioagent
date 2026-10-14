# Micromamba environments on Tianhe ln2. Source this; do not execute it.
# Names and prefixes are env-overridable because the R/Bioconductor env is
# still being installed and its final name will be reported separately.
#
#   TIANHE_MAMBA_BIN   micromamba binary (default ~/biomni-e1/bin/micromamba)
#   TIANHE_MAMBA_ROOT  root prefix (default ~/biomni-e1)
#   TIANHE_PY_ENV      python analysis env (default biomni_e1: pandas/scipy/gseapy/STAR/fastp)
#   TIANHE_R_ENV       R/Bioconductor env name (empty until it exists)
#   TIANHE_R_PREFIX    explicit prefix containing bin/Rscript (overrides TIANHE_R_ENV)
#   TIANHE_SC_ENV      optional scanpy env, activated only when TIANHE_ACTIVATE_SC=1
#   ZS_VIZ_PREFIX      figure engine env (R + python) used by plots/render.py.
#                      Default: ${TIANHE_MAMBA_ROOT}/mamba-root/envs/zs_viz. Kept separate from
#                      biomni_e1 / r_bio so figure packages never change analysis environments.

tianhe_activate_envs() {
  local mamba_root mamba_bin py_env r_env r_prefix
  mamba_root="${TIANHE_MAMBA_ROOT:-${HOME}/biomni-e1}"
  mamba_bin="${TIANHE_MAMBA_BIN:-${mamba_root}/bin/micromamba}"
  py_env="${TIANHE_PY_ENV:-biomni_e1}"
  r_env="${TIANHE_R_ENV:-}"
  r_prefix="${TIANHE_R_PREFIX:-}"
  if [[ -z "$r_prefix" && -n "$r_env" ]]; then
    r_prefix="${mamba_root}/mamba-root/envs/${r_env}"
  fi
  if [[ -x "$mamba_bin" ]]; then
    # Environments live under <root>/mamba-root/envs. Pointing the root prefix at
    # <root> itself makes `micromamba activate <name>` look in <root>/envs and fail.
    export MAMBA_ROOT_PREFIX="${TIANHE_MAMBA_PREFIX:-${mamba_root}/mamba-root}"
    # shellcheck disable=SC1090
    eval "$("$mamba_bin" shell hook -s bash)"
    micromamba activate "$py_env"
    echo "micromamba env=${py_env} root=${mamba_root}"
  else
    echo "micromamba not found at ${mamba_bin}; using PATH python (set TIANHE_MAMBA_BIN)"
  fi
  if [[ -n "$r_prefix" && -x "${r_prefix}/bin/Rscript" ]]; then
    export PATH="${r_prefix}/bin:${PATH}"
    echo "Rscript=${r_prefix}/bin/Rscript"
  elif [[ -n "$r_env" ]]; then
    echo "TIANHE_R_ENV=${r_env} 已配置但 ${r_prefix}/bin/Rscript 不存在，本次跳过 R"
  fi
  export ZS_VIZ_PREFIX="${ZS_VIZ_PREFIX:-${mamba_root}/mamba-root/envs/zs_viz}"
  if [[ -x "${ZS_VIZ_PREFIX}/bin/Rscript" ]]; then
    echo "figure engine=${ZS_VIZ_PREFIX}"
  else
    echo "figure engine missing at ${ZS_VIZ_PREFIX}; plot-pro-v1 will fail rather than draw a placeholder"
  fi
  # GATK is not in the micromamba env. Default to the installed wrapper only if it
  # exists and the caller has not chosen one; analysis.py still refuses to fall back
  # to bcftools when GATK is named, so a missing wrapper fails the job, not the result.
  local gatk_default="${TIANHE_GATK:-${HOME}/zhisheng-test/tools/gatk/gatk}"
  if [[ -z "${GATK:-}" && -x "$gatk_default" ]]; then
    export GATK="$gatk_default"
    echo "GATK=${GATK}"
  fi
  # GATK's bundled libgkl_*.so are x86-only, so on aarch64 HaplotypeCaller quietly runs the Java
  # PairHMM / Smith-Waterman. pipelines/tianhe/native/gkl_aarch64/build.sh builds drop-in
  # replacements; when PairHMM+utils are present, analysis.py selects them explicitly (and a
  # library that fails to load fails the job). Optional libgkl_smithwaterman.so enables
  # --smith-waterman AVX_ENABLED the same way.
  local gkl_dir="${ZS_GKL_NATIVE_DIR:-${HOME}/zhisheng-test/tools/gkl_aarch64/lib}"
  if [[ "${ZS_GKL_NATIVE:-1}" =~ ^(0|false|no)$ ]]; then
    unset ZS_GKL_NATIVE_DIR
    echo "GKL native PairHMM switched off (ZS_GKL_NATIVE=${ZS_GKL_NATIVE}); HaplotypeCaller uses the Java PairHMM"
  elif [[ -f "${gkl_dir}/libgkl_pairhmm.so" && -f "${gkl_dir}/libgkl_utils.so" && "$(uname -m)" == "aarch64" ]]; then
    export ZS_GKL_NATIVE_DIR="$gkl_dir"
    # GKL's loader only honours -Djava.library.path when this variable is set (any value).
    export USE_LIBRARY_PATH=1
    if [[ -f "${gkl_dir}/libgkl_smithwaterman.so" ]]; then
      echo "GKL native PairHMM+SW=${ZS_GKL_NATIVE_DIR}"
    else
      echo "GKL native PairHMM=${ZS_GKL_NATIVE_DIR} (Smith-Waterman still Java)"
    fi
  else
    unset ZS_GKL_NATIVE_DIR
    echo "GKL native PairHMM absent; HaplotypeCaller uses the Java PairHMM"
  fi
  if [[ "${TIANHE_ACTIVATE_SC:-0}" == "1" && -n "${TIANHE_SC_ENV:-}" && -x "$mamba_bin" ]]; then
    echo "TIANHE_SC_ENV=${TIANHE_SC_ENV}（按需在脚本内调用，不替换当前 python 环境）"
  fi
}
