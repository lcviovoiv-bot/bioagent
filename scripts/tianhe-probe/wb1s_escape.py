import os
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

# 逃逸进程：双重 fork + setsid，记录 PID + starttime，有限存活
escape_py = r'''import os, time, json
def st(pid):
    d = open("/proc/%d/stat" % pid).read()
    r = d.rfind(")")
    return d[r+2:].split()[19]
pid = os.fork()
if pid > 0:
    os._exit(0)
os.setsid()
p2 = os.fork()
if p2 > 0:
    os._exit(0)
m = os.getpid()
json.dump({"pid": m, "starttime": st(m), "ppid": os.getppid(), "session": os.getsid(0)}, open("/vol8/home/hnyy_lc/v41-validation/WB1S/wb1s-20261026-0838/escape.json", "w"))
time.sleep(120)
'''

launcher = "#!/bin/bash\ncd " + W + "\npython3 -c '" + escape_py.replace("'", "'\\''") + "'\necho LAUNCHER_EXIT\nexit 0\n"

sftp = c.open_sftp()
with sftp.open(W + "/escape_launcher.sh", 'w') as f:
    f.write(launcher)
sftp.close()

code, out, err = run(f"cd {W} && sbatch --partition=ft_test --nodes=1 --ntasks=1 --cpus-per-task=2 --time=00:03:00 --job-name=wb1s-escape --output={W}/escape.out --error={W}/escape.err escape_launcher.sh")
jobid = out.strip().split()[-1]
print("JOBID:", jobid)

for i in range(24):
    code, out, err = run(f"squeue -j {jobid} -h -o '%T' 2>/dev/null")
    st = out.strip()
    if st == '':
        break
    time.sleep(5)
print("job finished")

code, out, err = run(f"cat {W}/escape.json 2>/dev/null")
print("escape.json:", out.strip())
esc = json.loads(out) if out.strip() else {}
epid = esc.get('pid')

if epid:
    code, out, err = run(f"ps -p {epid} -o pid,ppid,sid,stat,etime,cmd 2>/dev/null")
    print("存活检查(作业已退出):")
    print(out if out.strip() else "(进程不存在)")
    code, out2, err = run(f"cat /proc/{epid}/stat 2>/dev/null | awk '{{print}}'")
    if out2.strip():
        cur = out2.split(')')[-1].split()[19]
        print(f"starttime 记录={esc.get('starttime')} 当前={cur} {'一致' if cur==esc.get('starttime') else '不一致'}")
    run(f"kill {epid} 2>/dev/null; echo CLEANED")

c.close()
print("DONE")
