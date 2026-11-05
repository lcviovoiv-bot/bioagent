# Linux acceptance: 18 offline tools inside the deployed A1 sandbox (2026-11-05)

Host: biomni-a1 (GCE asia-east1-c, 34.80.31.64), Ubuntu 22.04, kernel 6.8.0-1070-gcp.

Artifact: /opt/biogenius/app/services/biomni-worker/offline_tools.py (CRLF
checkout, 86,183 bytes; CRLF-stripped sha256
0d81c45e8b99e278708f252637f94f00722b3fa0a0a8be42539979a85ee92e5c, identical to
commit b629c3f9 in feat/biomni-offline-tools2-20261105).

## Method (no production restart)

1. Read the deployed sandbox configuration:
   BIOMNI_SANDBOX_RUNTIME_ROOT=/home/ubuntu/miniconda3/envs/biomni_e1
   BIOMNI_SANDBOX_PYTHON=.../bin/python3.11
   BIOMNI_SOURCE_ROOT=.../upstream/biomni
   BIOMNI_SANDBOX_BWRAP=/usr/bin/bwrap (bubblewrap 0.6.1)
2. Built the sandbox argv with the deployed a1_sandbox_session._mount_command
   (SessionConfig + deployed SOURCE.lock.json), then replaced the REPL payload
   argument with a temporary acceptance script and added one read-only bind for
   it. Every other mount and flag stayed exactly as production builds it.
3. Ran the bwrap child inside a transient delegated systemd unit
   a1-offline-acceptance-20261105134818.service (User=ubuntu, Delegate=yes,
   MemoryMax=1G, CPUQuota=50%). The unit was removed afterwards; production
   services were never restarted.

## Exact outputs

    PY_VERSION 3.11.18
    PYTHONPATH /upstream
    CGROUP_SELF 0::/system.slice/a1-offline-acceptance-20261105134818.service
    OFFLINE_IMPORT ok
    TOOLS 18
    SCHEMA bioagent.offline-tools/v1
    REVCOMP GCAT
    VERIF {"coverage_map":[{"end":120,"length":111,"primer":"New_primer_1","start":10},
           {"end":120,"length":111,"primer":"New_primer_2","start":10}],
           "is_fully_covered":true, "recommended_primers":[{"sequence":"ACGTACGTACGTACGTACGT",
           "gc":0.5,"tm":60.0,...}], "target_region":{"start":10,"end":120,"length":111}}
    ASM {"assembled_sequence":"GGAGACCCCCCTTTTGGTCTCACGTGAACCGGTTTGGG",
         "assembly_order":["f1"],"backbone_fragment_size":22,"cuts_used":2,
         "fragments_used":1,
         "message":"Successfully assembled 1 fragments in correct order","success":true}
    BIOMNI /upstream/biomni/__init__.py
    BIOMNI_TOOL ok
    NETWORK blocked OSError
    EXIT 0

design_verification_primers("ACGT" * 200, (10, 120), coverage_length=200)
reports is_fully_covered: true; the duplicate primer is upstream's own
greedy-gap behaviour, not a mirror difference (differential tests agree).

## bwrap / cgroup evidence

    UNSHARE_NET True
    RO_BINDS:
      /usr, /bin, /lib, /lib64                 -> same paths
      .../upstream/biomni/biomni               -> /upstream/biomni
      /home/ubuntu/miniconda3/envs/biomni_e1   -> /runtime
      .../offline_tools.py                     -> /upstream/offline_tools.py
      .../a1_sandbox_payload.py                -> /a1_sandbox_payload.py
      /tmp/a1-offline-acceptance/accept.py     -> /accept.py

    systemctl show a1-offline-acceptance-20261105134818.service
      ControlGroup=/system.slice/a1-offline-acceptance-20261105134818.service
      Delegate=yes  User=ubuntu  MemoryMax=1073741824  CPUQuotaPerSecUSec=500ms
      memory.max = 1073741824
      cpu.max    = 50000 100000
      cgroup.controllers = cpuset cpu io memory hugetlb pids rdma misc

    systemd-cgls:
      /system.slice/a1-offline-acceptance-20261105134818.service
      |- 562064 /usr/bin/python3 /tmp/a1-offline-acceptance/driver.py
      |- 562067 /usr/bin/bwrap --clearenv --setenv PATH /usr/bin:/bin ...
      |- 562068 /usr/bin/bwrap ...
      |- 562069 /runtime/bin/python3.11 -I -B /accept.py

    CHILD_FLAGS CapEff: 0000000000000000

## Dependencies

None missing. The runtime already provides Biopython, numpy and pandas, so both
import biomni and import biomni.tool succeed from /upstream.

The one non-obvious dependency is the payload's explicit
sys.path.insert(0, "/upstream"): the interpreter runs with -I, which ignores
PYTHONPATH, so offline_tools (like biomni) is only importable because
a1_sandbox_payload.py adds that path (its comment names offline_tools). Any
future payload change that drops that line breaks both imports.

## Cleanup

/tmp/a1-offline-acceptance removed; no residual transient units, cgroups or
processes; a1-chat, biomni-rpc-a1, a1-controller and a1-guardian still active
with unchanged ActiveEnterTimestamp / MainPID.
