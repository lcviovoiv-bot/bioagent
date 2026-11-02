#!/bin/bash
#SBATCH --job-name=a1-bwrap-probe
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem=256M
#SBATCH --time=00:02:00
#SBATCH --output=a1-bwrap-%j.log
set -u
umask 077
BIN="$HOME/a1-prod-20261031/bin/bwrap"
printf 'node=%s job=%s\n' "$SLURMD_NODENAME" "$SLURM_JOB_ID"
sha256sum "$BIN"
"$BIN" --version
args=(--unshare-user --unshare-pid --unshare-net --die-with-parent)
for directory in /usr /bin /lib /lib64; do
 if [[ -d "$directory" ]]; then args+=(--ro-bind "$directory" "$directory"); fi
done
"$BIN" "${args[@]}" --proc /proc --dev /dev --tmpfs /tmp -- /bin/true
result=$?
printf 'minimal_private_proc_bwrap_exit=%s\n' "$result"
exit "$result"
