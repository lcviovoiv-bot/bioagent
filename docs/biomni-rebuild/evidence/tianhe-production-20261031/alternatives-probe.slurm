#!/bin/bash
#SBATCH --job-name=a1-resource-alternatives
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem=256M
#SBATCH --time=00:02:00
#SBATCH --output=a1-alternatives-%j.log
umask 077
printf 'node=%s job=%s\n' "$SLURMD_NODENAME" "$SLURM_JOB_ID"
if test -r /dev/kvm && test -w /dev/kvm; then echo KVM_RW=yes; else echo KVM_RW=no; fi
for tool in qemu-system-aarch64 lkvm crosvm firecracker apptainer singularity; do
 command -v "$tool" || printf '%s=not_installed\n' "$tool"
done
cat /proc/self/cgroup
for root in /sys/fs/cgroup/memory/system.slice/slurmd.service /sys/fs/cgroup/cpu/system.slice/slurmd.service /sys/fs/cgroup/cpu,cpuacct/system.slice/slurmd.service /sys/fs/cgroup/pids/system.slice/slurmd.service; do
 for name in memory.limit_in_bytes cpu.cfs_quota_us cpu.cfs_period_us pids.max; do
  if test -r "$root/$name"; then printf '%s=' "$root/$name"; cat "$root/$name"; fi
 done
done
