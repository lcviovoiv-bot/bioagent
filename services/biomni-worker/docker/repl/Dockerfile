# Offline REPL fixture only: no controller, broker, R or full Biomni toolset.
# Build with --network=none and --pull=false from an already cached exact image.
FROM python@sha256:d50fb7611f86d04a3b0471b46d7557818d88983fc3136726336b2a4c657aa30b
RUN mkdir -p /opt/bioagent /work && chmod 0555 /opt/bioagent /work
COPY --chmod=0444 a1_sandbox_payload.py /opt/bioagent/a1_sandbox_payload.py
USER 65534:65534
WORKDIR /work
ENTRYPOINT ["/usr/local/bin/python", "-I", "-u", "/opt/bioagent/a1_sandbox_payload.py"]
