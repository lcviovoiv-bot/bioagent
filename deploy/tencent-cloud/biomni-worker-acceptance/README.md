# Immutable runtime and storage prerequisites

This is a proposal and a read-only prerequisite check. A1 remains disabled.
Nothing here provisions or authorizes a host, a production service, or an
execution. `immutable_runtime.py` is not wired into the worker backend.

An operator must provision a separately reviewed source tree and runtime tree,
and a root-owned immutable manifest with this structure:

```json
{"version":1,"trees":{"source":{"root":"/absolute/source","files":{"code.py":"<lowercase sha256>"}},"runtime":{"root":"/absolute/runtime","files":{"bin/python":"<lowercase sha256>"}}}}
```

The snapshot and storage checks require Linux; other platforms are rejected.
The manifest must enumerate every regular file in each tree and be generated
from the independently reviewed build, never from the live worker checkout at
startup. The checker requires root ownership, no writable bits on tree objects
or manifest, no group/world writable ancestors, no symlinks, special files or
hard-linked regular files, non-overlapping trees, exact inventory and hashes.
It trusts root and assumes no privileged concurrent mutation. Python runtimes
using symlinks or hard links require a separately prepared compatible image.

`verify_bounded_storage(path, max_bytes=..., max_inodes=...)` checks the actual
mount table for an exact writable tmpfs filesystem-root mount and checks its
reported total byte and inode capacities against positive limits. It rejects
unbounded, missing, mismatched, or oversized storage and never falls back to
persistent storage. The mount must already exist; this function does not create
it. These limits are ceilings on the whole filesystem, not evidence of a
dedicated per-run mount. The operator must independently ensure a fixed,
dedicated mount per run and prevent mount substitution throughout execution.

Acceptance additionally requires independent real-host verification of the
namespace and cgroup boundary, resource limits, storage exhaustion behavior,
cancellation and complete cleanup. Static checks and mocked unit tests cannot
establish those properties. Do not enable A1 on the strength of this proposal.
