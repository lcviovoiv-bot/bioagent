import paramiko, time, json
key = paramiko.Ed25519Key.from_private_key_file(os.environ.get("TIANHE_SSH_KEY", os.path.expanduser("~/.ssh/id_ed25519")))
c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect('25.8.100.22', username='hnyy_lc', pkey=key, timeout=20, allow_agent=False, look_for_keys=False)
def run(cmd, timeout=120):
    i, o, e = c.exec_command(cmd, timeout=timeout)
    out = o.read().decode('utf-8','replace'); err = e.read().decode('utf-8','replace')
    return o.channel.recv_exit_status(), out, err

W = "/vol8/home/hnyy_lc/v41-validation/WB1S/wb1s-20261026-0838"

# 作业A：启动逃逸进程(sleep 600)后立即退出
job_a = '''#!/bin/bash
python3 - <<'PY'
import os, time, json
def st(pid):
    d = open("/proc/%d/stat" % pid).read()
    return d[d.rfind(")")+2:].split()[19]
pid = os.fork()
if pid > 0:
    os._exit(0)
os.setsid()
p2 = os.fork()
if p2 > 0:
    os._exit(0)
m = os.getpid()
json.dump({"pid": m, "starttime": st(m), "ppid": os.getppid(), "session": os.getsid(0)}, open("/vol8/home/hnyy_lc/v41-validation/WB1S/wb1s-20261026-0838/escape3.json", "w"))
time.sleep(600)
PY
echo "JOB_A_EXIT"
'''
sftp = c.open_sftp()
with sftp.open(W + "/escape_a.sh", 'w') as f:
    f.write(job_a)
sftp.close()

code, out, err = run(f"cd {W} && sbatch --partition=ft_test --nodelist=cn6162 --nodes=1 --ntasks=1 --cpus-per-task=2 --time=00:02:00 --job-name=wb1s-escA --output={W}/escA.out --error={W}/escA.err escape_a.sh")
jobid = out.strip().split()[-1]
print("作业A JOBID:", jobid)

# 等作业A结束（启动逃逸进程后立即退出）
for i in range(20):
    code, out, err = run(f"squeue -j {jobid} -h -o '%T' 2>/dev/null")
    if out.strip() == '':
        break
    time.sleep(5)
print("作业A已结束")

# 读逃逸进程记录
code, out, err = run(f"cat {W}/escape3.json 2>/dev/null")
print("escape3.json:", out.strip())
esc = json.loads(out) if out.strip() else {}
epid = esc.get('pid'); est = esc.get('starttime')

# 用 srun 在 cn6162 上检查逃逸进程
check = f'srun -p ft_test --nodelist=cn6162 --time=00:02:00 bash -c "ps -p {epid} -o pid,ppid,sid,stat,etime 2>/dev/null; echo ---; cat /proc/{epid}/stat 2>/dev/null | awk \'{{print \\$22}}\'"'
code, out, err = run(check)
print(f"\n===== 作业A退出后，cn6162 上逃逸进程 {epid} 检查 =====\n{out}{err}")

# 清理
run(f'srun -p ft_test --nodelist=cn6162 --time=00:02:00 bash -c "kill {epid} 2>/dev/null; echo CLEANED"')
c.close()
print("DONE")
