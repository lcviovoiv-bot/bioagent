import os
import paramiko
key = paramiko.Ed25519Key.from_private_key_file(os.environ.get("TIANHE_SSH_KEY", os.path.expanduser("~/.ssh/id_ed25519")))
c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect('25.8.100.22', username='hnyy_lc', pkey=key, timeout=20, allow_agent=False, look_for_keys=False)

def run(cmd, timeout=60):
    i, o, e = c.exec_command(cmd, timeout=timeout)
    out = o.read().decode('utf-8','replace')
    err = e.read().decode('utf-8','replace')
    code = o.channel.recv_exit_status()
    return code, out, err

cmds = [
    "which sbatch srun squeue sinfo scontrol 2>/dev/null",
    "scontrol show config 2>/dev/null | grep -iE 'ProctrackType|TaskPlugin|JobAcctGatherType|KillWait' ",
    "sinfo -o '%P %N %t %c %m' 2>/dev/null | head -20",
    "ls -d ~/biomni-e1 ~/t22-smoke ~/v41-validation 2>/dev/null",
    "ls ~/biomni-e1/mamba-root/envs 2>/dev/null",
    "df -h ~ | tail -1",
    "cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null",
    "unshare --user --pid --mount --fork echo USERNS_OK 2>&1 | head -3",
]
for cmd in cmds:
    code, out, err = run(cmd)
    print(f"\n### {cmd}\n[exit {code}]\n{out}{err if err.strip() else ''}")

c.close()
print("\nDONE")
