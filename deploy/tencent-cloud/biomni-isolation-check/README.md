# Provider-free Tencent isolation check — proposal only

Target: existing Lighthouse instance `lhins-qjfyga9u`, `ap-shanghai`, Ubuntu
24.04 x86_64, 2 CPU / 2 GiB. This package does not install or execute itself.
It tests commit `c0465ef975e123a86ba91d752c3b85b80940b5e5`; it is not a new
production backend, public endpoint, deployment of Next/gateway, or approval
to enable A1. No R, model, provider credential, API key, HTTP server, or socket
connection is used. Existing production services and configuration stay untouched.

## Facts still required before any remote changes

- Confirm the target `/etc/machine-id` via the authorized read-only channel.
  Put that value only in the private non-secret check env file; do not guess it.
- Inspect systemd version and support for `DelegateSubgroup=supervisor`,
  `Delegate=cpu memory pids`, and the unit's hardening properties. Inspect
  cpu/memory/pids controller availability and `cgroup.kill` on this host.
- Confirm `biogenius-isocheck` does not belong to an existing unrelated service.
  The proposed account/group has no login and no privileged/supplementary groups.
  Obtain its actual numeric IDs after provisioning; none are hardcoded.
- Verify the historical private Python tree still exists at
  `/opt/biogenius-acceptance-20261025/runtime`, has no secret/user files, has
  the pinned BioPython 1.88 dependencies, and is not mutable by the check user.
  Recheck its recorded source/package hashes. Do not use system Python as the
  child fallback or install new packages under this proposal.
- Inspect installed `/usr/bin/bwrap` version/hash/mode and the active AppArmor
  userns policy. Existing evidence does not prove the new helper can execute.
- Measure current available RAM, production service peaks, disk headroom and
  CPU load. Even the small check needs sufficient headroom for its 384 MiB cap.
  Do not run full scientific R here: V49 A1 peaked at 1,199,894,528 bytes;
  the separate baseline's 1,077,755,904-byte peak is not the A1 measurement.

Missing facts cause a blocked result, not removal of a guard or a broader bind.

## Concrete approval scope

Approval would authorize **only** the following changes on the named instance:

1. Create dedicated non-login system account/group `biogenius-isocheck` if absent
   and confirmed unrelated; give it no sudo, production file access, or API keys.
2. Stage this reviewed bundle under
   `/opt/biogenius-isolation-check-c0465ef9`, root-owned and read-only to the
   account. Create `bin/bwrap` there from the verified installed binary,
   root:`biogenius-isocheck`, mode 0750, no setuid/setgid. Verify copied SHA256.
3. Install the proposed one-shot unit and a root-owned, mode-0600 env file at
   `/etc/biogenius-isolation-check-c0465ef9.env`, containing only the actual
   machine ID, approved manifest SHA256, approved helper SHA256 and verified
   Python runtime path.
4. Delegate cpu/memory/pids only below
   `/sys/fs/cgroup/system.slice/biogenius-isolation-check-c0465ef9.service`.
   systemd places the supervisor in its `supervisor` leaf; the bootstrap refuses
   a populated delegated root or unexpected membership/ownership.
5. Start this unit once, with outer CPUQuota=100% (one core), MemoryMax=384M,
   MemorySwapMax=0, TasksMax=64, 180-second start timeout and 15-second stop
   timeout. It uses the existing backend to run one fixed EcoRI computation:
   child memory 192 MiB, CPU 6 seconds, wall 10 seconds, pids 16, output 64 KiB.
   PrivateNetwork and an AF_UNIX/AF_NETLINK-only allowlist apply to the whole
   check. AF_NETLINK is needed for bwrap's isolated loopback setup; AF_INET and
   AF_INET6 remain excluded. This local kernel socket family is broader than
   NETLINK_ROUTE alone and requires explicit security-policy approval.
6. **Only if the exact helper is blocked by AppArmor**, separately review and
   approve the proposed exact-path `apparmor-profile.example`. Validate it
   against the installed parser/ABI before loading. This is a userns
   compatibility exception, not extra confinement. Do not change the global
   userns sysctl, system bwrap profile, kernel policy, or production units.

The profile in step 6 is not part of an unconditional start approval. Never
turn off AppArmor or relax namespaces/cgroup checks to make the test pass.

The initial approved r2 unit allowed only AF_UNIX. A separately approved r3
diagnostic captured `Failed to create NETLINK_ROUTE socket: Address family not
supported by protocol`; both attempts retained their results and cleaned their
run cgroups. The current unit file contains the proposed one-line AF_NETLINK
compatibility correction. An existing installation must not be overwritten or
restarted using the initial-install commands below: archive each prior result
and obtain approval for the exact revised unit and one additional check.
The r3 diagnostic probe and its manifest differ from this initial probe and
are recorded separately in the integration evidence directory. Neither a
syntax check nor that diagnostic failure is a successful isolation acceptance.

## Local preparation and host review commands

Run locally with Python 3.12; the output directory must not exist:

```text
python -B deploy/tencent-cloud/biomni-isolation-check/prepare_bundle.py --output <new-owned-bundle-directory>
```

The packager archives only the pinned commit's worker and upstream trees and
copies the reviewed bootstrap/probe. Record its printed manifest SHA256.
Transfer the inert bundle through the approved management channel. Before
activation, verify its manifest/hash and root ownership. Do not copy a live
application working tree, `.env`, database, user input or existing credentials.

These host commands are a review checklist, not commands to run now. Use
`systemd-analyze verify <reviewed-unit-file>` before installation; inspect
`apparmor_parser --help` and use its documented no-load validation mode if a
profile is proposed. Fill the env example with verified metadata. A systemd
unknown-property warning is a stop condition, including DelegateSubgroup.

After approval, an administrator may use the following explicit staging
commands, with `<reviewed-bundle>` replaced by the newly verified inert bundle.
If either the account or target directory already exists, stop and inspect;
these commands are not permission to overwrite or repurpose it.

```sh
set -eu
if getent passwd biogenius-isocheck || getent group biogenius-isocheck; then
  echo 'Existing identity requires inspection; stopping.' >&2
  exit 1
fi
test ! -e /opt/biogenius-isolation-check-c0465ef9
test ! -L /opt/biogenius-isolation-check-c0465ef9
useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin biogenius-isocheck
install -d -o root -g biogenius-isocheck -m 0750 /opt/biogenius-isolation-check-c0465ef9
```

Copy only the approved bundle into that new directory using the management
channel's file transfer, then apply ownership/modes only below that exact path:

```sh
set -eu
test "$(realpath -e /opt/biogenius-isolation-check-c0465ef9)" = /opt/biogenius-isolation-check-c0465ef9
test -z "$(find /opt/biogenius-isolation-check-c0465ef9 -xdev -type l -print -quit)"
chown -R root:biogenius-isocheck /opt/biogenius-isolation-check-c0465ef9
find /opt/biogenius-isolation-check-c0465ef9 -xdev -type d -exec chmod 0750 {} +
find /opt/biogenius-isolation-check-c0465ef9 -xdev -type f -exec chmod 0640 {} +
install -d -o root -g biogenius-isocheck -m 0750 /opt/biogenius-isolation-check-c0465ef9/bin
install -o root -g biogenius-isocheck -m 0750 /usr/bin/bwrap /opt/biogenius-isolation-check-c0465ef9/bin/bwrap
sha256sum /usr/bin/bwrap /opt/biogenius-isolation-check-c0465ef9/bin/bwrap
systemd-analyze verify /opt/biogenius-isolation-check-c0465ef9/biogenius-isolation-check-c0465ef9.service
install -o root -g root -m 0644 /opt/biogenius-isolation-check-c0465ef9/biogenius-isolation-check-c0465ef9.service /etc/systemd/system/biogenius-isolation-check-c0465ef9.service
```

An administrator must prepare and review the filled metadata env separately,
then install it root:root 0600 at the exact env path. No credentials belong
there. The bootstrap verifies the approved host, manifest and helper digest.
It refuses a writable or non-root-owned bundle.

After the named approval and staging, the only start commands are:

```sh
systemctl daemon-reload
systemctl start biogenius-isolation-check-c0465ef9.service
systemctl show biogenius-isolation-check-c0465ef9.service -p Result -p ExecMainStatus
cat /var/lib/biogenius-isolation-check-c0465ef9/result.json
```

Do not `enable` the unit; it deliberately has no Install section. A prior
`result.json` is never overwritten; archive it separately before any newly
approved rerun. Retrying is a new check, not automatic recovery.

## Result and rollback

Success requires source-lock and backend preflight, correct real fixed-tool
output, kernel limit observations and removal of every newly-created run
cgroup. Failure or uncertainty is blocked. This small probe does not exercise
OOM/timeout pressure, hostile descendants, live credential separation or a
network attack test; those remain later acceptance work. No paid execution or
production feature flag may be enabled on the basis of this result.

If failed or interrupted, `systemctl stop biogenius-isolation-check-c0465ef9.service`
uses KillMode=control-group. Inspect its own cgroup until populated=0 and all
run children are absent; do not remove a populated cgroup or touch another
unit. Preserve `result.json`, unit result, source manifest and relevant journal
metadata before cleanup. Restore only this check's files/permissions:

- Remove the installed one-shot unit and env file after stopping; run
  `systemctl daemon-reload` and
  `systemctl reset-failed biogenius-isolation-check-c0465ef9.service`.
- If the approved exact-path AppArmor profile was loaded, unload **that profile
  only** with its reviewed file using the installed parser's documented removal
  command. Leave global AppArmor/userns settings unchanged.
- Preserve evidence under an operator-owned archive. Remove the check account
  only if it was created for this check and has no remaining processes/files.
  Remove only the confirmed versioned bundle/state paths after archiving.
- Do not alter the retained Python/R trees, Next/gateway units, production
  checkout, database, wallet, routing, firewall or public listeners.

The legacy `biomni-worker.service.example` is intentionally not reused: its
legacy policy, disabled A1, namespace restriction and protected cgroups do not
provide this delegated backend. Production billing and worker deployment
remain separate reviewed work after this provider-free validation.
