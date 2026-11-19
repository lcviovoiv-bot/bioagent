import paramiko, time, json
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

W = "/vol8/home/hnyy_lc/v41-validation/WB1S/wb1s-20261026-0838"

# 作业脚本：启动逃逸进程(sleep 300)后，主进程 sleep 120 保持运行
job_script = '''#!/bin/bash
W=/vol8/home/hnyy_lc/v41-validation/WB1S/wb1s-20261026-0838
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
json.dump({"pid": m, "starttime": st(m), "ppid": os.getppid(), "session": os.getsid(0), "t": time.time()}, open("/vol8/home/hnyy_lc/v41-validation/WB1S/wb1s-20261026-0838/escape2.json", "w"))
time.sleep(300)
PY
echo "MAIN_SLEEP_START"
sleep 120
echo "MAIN_SLEEP_END"
'''

sftp = c.open_sftp()
with sftp.open(W + "/cancel_test.sh", 'w') as f:
    f.write(job_script)
sftp.close()

code, out, err = run(f"cd {W} && sbatch --partition=ft_test --nodes=1 --ntasks=1 --cpus-per-task=2 --time=00:05:00 --job-name=wb1s-cancel --output={W}/cancel.out --error={W}/cancel.err cancel_test.sh")
jobid = out.strip().split()[-1]
print("JOBID:", jobid)

# 等作业开始运行（逃逸进程已启动）
time.sleep(15)
code, out, err = run(f"cat {W}/escape2.json 2>/dev/null")
print("escape2.json:", out.strip())
esc = json.loads(out) if out.strip() else {}
epid = esc.get('pid')

# 检查逃逸进程运行中是否存活
if epid:
    code, out, err = run(f"ps -p {epid} -o pid,ppid,sid,stat,etime 2>/dev/null")
    print("scancel 前逃逸进程状态:")
    print(out.strip() or "(不存在)")

# scancel 取消作业
code, out, err = run(f"scancel {jobid}")
print(f"\nscancel {jobid}: exit {code} {out}{err}")

# 等 Slurm 清理（KillWait 可能较长，先等 10 秒观察）
time.sleep(10)
code, out, err = run(f"squeue -j {jobid} -h -o '%T' 2>/dev/null")
print(f"作业状态: '{out.strip()}'")

code, out, err = run(f"ps -p {epid} -o pid,ppid,sid,stat,etime 2>/dev/null")
print("scancel 后逃逸进程状态(10s):")
print(out.strip() or "(已被清理)")

# 再等一会确认
time.sleep(15)
code, out, err = run(f"ps -p {epid} -o pid,ppid,sid,stat,etime 2>/dev/null")
print("scancel 后逃逸进程状态(25s):")
print(out.strip() or "(已被清理)")

# 清理
run(f"kill {epid} 2>/dev/null; echo CLEANED")
c.close()
print("\nDONE")
