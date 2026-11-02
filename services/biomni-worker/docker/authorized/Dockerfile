# Reviewable candidate, NEVER production approval. No pull/dependency download.
# Build context must be services/biomni-worker, only after reviewing cached base.
FROM python@sha256:d50fb7611f86d04a3b0471b46d7557818d88983fc3136726336b2a4c657aa30b
USER 0:0
COPY a1_sandbox_payload.py a1_docker_input_stream.py a1_docker_sealed.py a1_guardian_payload_bootstrap.py /opt/bioagent/lib/
COPY docker/authorized/a1-payload /opt/bioagent/bin/a1-payload
RUN chmod 0555 /opt/bioagent/bin/a1-payload && chmod 0444 /opt/bioagent/lib/*.py
WORKDIR /work
USER 65534:65534
ENTRYPOINT ["/opt/bioagent/bin/a1-payload"]
CMD []
