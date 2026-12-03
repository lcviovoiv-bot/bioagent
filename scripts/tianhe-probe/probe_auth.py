import os
import paramiko, sys

HOST = "25.8.100.22"
USER = "hnyy_lc"

# 1) 探测服务器支持的认证方式（不真正登录）
t = paramiko.Transport((HOST, 22))
t.start_client(timeout=15)
print("server banner:", t.remote_version)
print("auth methods for user:", t.auth_none(USER) if False else "(见下方)")
try:
    t.auth_none(USER)
except paramiko.BadAuthenticationType as e:
    print("supported auth types:", e.allowed_types)
except Exception as e:
    print("auth_none result:", repr(e))

# 2) 尝试公钥登录（验证我们刚才是否已通过之前某次成功装上了，或检查能否用公钥）
t.close()

client = paramiko.SSHClient()
client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
for pwd in ["2r7rWVzEL", "kKbba_5SX"]:
    try:
        c = paramiko.SSHClient()
        c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        c.connect(HOST, username=USER, password=pwd, timeout=15,
                  allow_agent=False, look_for_keys=False)
        print(f"PASSWORD_OK for pwd hash-start={pwd[:3]}...")
        c.close()
    except Exception as e:
        print(f"pwd {pwd[:3]}... -> FAIL ({type(e).__name__})")

# 3) 尝试本机公钥
try:
    key = paramiko.Ed25519Key.from_private_key_file(os.environ.get("TIANHE_SSH_KEY", os.path.expanduser("~/.ssh/id_ed25519")))
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(HOST, username=USER, pkey=key, timeout=15,
              allow_agent=False, look_for_keys=False)
    print("PUBKEY_OK")
    c.close()
except Exception as e:
    print(f"pubkey -> FAIL ({type(e).__name__}: {e})")

print("DONE")
