import os
import paramiko, time, uuid
key = paramiko.Ed25519Key.from_private_key_file(os.environ.get("TIANHE_SSH_KEY", os.path.expanduser("~/.ssh/id_ed25519")))
c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect('25.8.100.22', username='hnyy_lc', pkey=key, timeout=20, allow_agent=False, look_for_keys=False)

def run(cmd, timeout=120):
    i, o, e = c.exec_command(cmd, timeout=timeout)
    out = o.read().decode('utf-8','replace')
    err = e.read().decode('utf-8','replace')
    code = o.channel.recv_exit_status()
    return code, out, err

runid = "wb1s-20261026-0838"
workdir = f"/vol8/home/hnyy_lc/v41-validation/WB1S/{runid}"
code, out, err = run(f"mkdir -p {workdir} && echo {workdir}")
print(f"[mkdir {code}] {out.strip()}")

# 上传探测脚本
probe = r'''#!/bin/bash
echo "=== NODE ==="; hostname
echo "=== CGROUP ==="; cat /proc/self/cgroup
echo "=== CPUSET ==="; cat /sys/fs/cgroup/cpuset/cpuset.cpus 2>/dev/null || echo "cpuset not readable"
echo "=== NPROC ==="; nproc
echo "=== MEM LIMIT ==="; cat /sys/fs/cgroup/memory/memory.limit_in_bytes 2>/dev/null || echo "mem cgroup not readable"
echo "=== UNSHARE USER ==="; unshare --user --map-root-user echo USER_NS_OK 2>&1 || echo USER_NS_FAIL
echo "=== UNSHARE PID ==="; unshare --pid --fork --mount-proc echo PID_NS_OK 2>&1 || echo PID_NS_FAIL
echo "=== UNSHARE MOUNT ==="; unshare --mount echo MOUNT_NS_OK 2>&1 || echo MOUNT_NS_FAIL
echo "=== UNSHARE NET ==="; unshare --net echo NET_NS_OK 2>&1 || echo NET_NS_FAIL
echo "=== CGROUP WRITE TEST ==="; mkdir /sys/fs/cgroup/memory/wb1s_test 2>&1 || echo "cgroup mkdir DENIED"
echo "=== SLURM ENV ==="; env | grep -iE 'SLURM_CPUS|SLURM_MEM|SLURM_JOB_ID|SLURM_NODELIST|SLURM_TASKS'
'''
sftp = c.open_sftp()
with sftp.open(f"{workdir}/probe-ns.sh", 'w') as f:
    f.write(probe)
sftp.close()
print("script uploaded")

# 提交作业
code, out, err = run(f"cd {workdir} && sbatch --partition=ft_test --nodes=1 --ntasks=1 --cpus-per-task=4 --mem=4G --time=00:05:00 --job-name=wb1s-ns --output={workdir}/probe-ns.out --error={workdir}/probe-ns.err probe-ns.sh")
print(f"[sbatch {code}]\n{out}{err}")
jobid = out.strip().split()[-1] if out.strip() else None
print("JOBID:", jobid)

# 轮询
for i in range(30):
    code, out, err = run(f"squeue -j {jobid} -h -o '%T' 2>/dev/null")
    st = out.strip()
    print(f"  poll {i}: '{st}'")
    if st == '':
        break
    time.sleep(10)

# 拉结果
code, out, err = run(f"cat {workdir}/probe-ns.out 2>/dev/null")
print(f"\n===== probe-ns.out =====\n{out}")
code, out, err = run(f"cat {workdir}/probe-ns.err 2>/dev/null")
print(f"===== probe-ns.err =====\n{out[:2000]}")
c.close()
print("DONE")
