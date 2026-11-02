# Fixture-derived candidate only; this digest is not production approval.
# Build with --pull=false --network=none and an already-present local image.
FROM python@sha256:d50fb7611f86d04a3b0471b46d7557818d88983fc3136726336b2a4c657aa30b
USER 0:0
COPY a1_sandbox_payload.py /opt/bioagent/lib/a1_sandbox_payload.py
COPY docker/production/a1-payload /opt/bioagent/bin/a1-payload
RUN chmod 0555 /opt/bioagent/bin/a1-payload && chmod 0444 /opt/bioagent/lib/a1_sandbox_payload.py
WORKDIR /work
USER 65534:65534
ENTRYPOINT ["/opt/bioagent/bin/a1-payload"]
