# A1 payload image candidate

This is an offline-buildable packaging candidate, not an A1 execution backend.
The fixed entrypoint starts the packaged `a1_sandbox_payload.py` with isolated
Python and a cleared environment. The payload accepts and executes untrusted
source; it is not a controller or an isolation boundary. The image must never
be used independently as production isolation. No RPC selector is added here.

The current image does not contain a verified complete Biomni source and
scientific dependency closure, and does not provide R. Its `/work` directory
is root-owned and is not writable by the non-root payload under the candidate
read-only Docker policy; operations requiring work files will fail. The policy
mounts only `/tmp`. An approved writable work area and sealed input/output
transport must be designed and enforced before use.

The Dockerfile fixes a fixture-derived Python base digest. It was observed locally
as `linux/amd64`; this is not production approval, provenance validation, or
proof of compatibility with other architectures. Build only after independently
validating the already-local base image by digest, including its provenance,
filesystem, metadata, and absence of credentials. From `services/biomni-worker`,
with the pinned reference already present locally:

```sh
docker image inspect 'python@sha256:d50fb7611f86d04a3b0471b46d7557818d88983fc3136726336b2a4c657aa30b'
docker build --pull=false --network=none \
  -f docker/production/Dockerfile -t a1-payload-candidate .
```

Docker may resolve the `FROM` reference even with build networking disabled;
`--pull=false` and a preloaded digest are required. The caller must verify that
the builder also honors these options; an unavailable base must fail rather
than fetch. Do not pass secrets or credentials in the build context. Pinning the
base is not proof of trust, and image labels or this Dockerfile cannot prove
that the effective container matches policy.

Before enabling execution as a backend, implement and independently validate a
complete pinned A1 dependency/source closure, a trusted controller with signed
admission and revocation, resource accounting, durable recovery, and cancellation
with proven container and descendant cleanup. The controller must verify the
resulting image digest and effective configuration. Authorization and cleanup
are not implemented by this image or entrypoint. Keep backend selection disabled
until these gates exist and are verified.
