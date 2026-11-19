import os
import paramiko

HOST = "25.8.100.22"
USER = "hnyy_lc"
key = paramiko.Ed25519Key.from_private_key_file(os.environ.get("TIANHE_SSH_KEY", os.path.expanduser("~/.ssh/id_ed25519")))

c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect(HOST, username=USER, pkey=key, timeout=15, allow_agent=False, look_for_keys=False)
print("PUBKEY_LOGIN_OK")

def run(cmd, timeout=60):
    i, o, e = c.exec_command(cmd, timeout=timeout)
    out = o.read().decode("utf-8", "replace")
    err = e.read().decode("utf-8", "replace")
    code = o.channel.recv_exit_status()
    return code, out, err

cmds = [
    "nproc",
    "free -h | head -2",
    "df -h ~ | tail -1",
    "which gcc g++ gfortran python3 java mpirun 2>/dev/null",
    "gcc --version 2>/dev/null | head -1",
    "python3 --version 2>/dev/null",
    "ls /opt 2>/dev/null",
    "module avail 2>&1 | head -20",
    "which sbatch srun squeue sinfo 2>/dev/null",
    "ls ~",
]
for cmd in cmds:
    code, out, err = run(cmd)
    print(f"\n### {cmd}\n{out}{err if err and err.strip() else ''}")

c.close()
print("\nDONE")
