# biomni-a1 authorized data-plane smoke

A1 node only. Do not apply this on a production worker, and do not change DNS.

The loopback plane mounts approved vault bytes at `/inputs` inside bubblewrap and returns artifacts for the approved `copy` or `sha256` operations. It does not call `broker-preprod.bioagent.cloud` and it does not execute model-written code.

## Unit changes on biomni-a1 only

`biomni-rpc-a1.service` (and the app process, if it should use the same client):

- `BIOGENIUS_A1_AUTHORIZED_DATA_PLANE=loopback`
- `BIOGENIUS_A1_DATA_ENABLED=1`
- `BIOGENIUS_A1_DATA_POLICY=sealed-inputs-artifacts-v1` on the Node worker only
- `BIOMNI_DATA_PATH` absolute, not a symlink, writable by uid 2102
- `bubblewrap` installed and executable (`bwrap` on `PATH`, or `BIOMNI_SANDBOX_BWRAP` set to that absolute path)

Leave `broker-client.json` unused by this plane. `https://broker-preprod.bioagent.cloud` is not a broker; `load_broker_client_config` already rejects any non-loopback base URL. Do not point DNS at it.

Restart only `biomni-rpc-a1`. Do not restart production workers.

## Smoke

1. `POST /v1/approved-runs/{runId}/inputs/{revision}/{fileId}` with the worker bearer and `X-Biogenius-Input-Metadata` (base64 JSON identity). Expect `200` and `{receiptId, identityDigest}`. A missing vault returns `503 scientific_data_store_unavailable`, not a receipt.
2. `POST /v2/authorized-runs/execute` with the same bearer, `Idempotency-Key: {runId}:{revision}`, and the four `X-Biogenius-*` envelope headers. The body carries `stagedInputs`, `inputReceipts`, and `plan.params.dataPlane`:

```json
{"schema": 1, "operations": [{"op": "copy", "input": "<fileId>", "output": "copy.txt"}]}
```

3. Expect `200`, `status: completed`, `text` containing `/inputs/f_<fileId>` and the input sha256, plus an artifact URI. `202` is not success for this plane.
4. `GET /v1/approved-runs/{runId}/artifacts/{revision}/{receiptId}` with `X-Biogenius-Artifact-Digest` set to the digest in that URI. The bytes must equal the approved input for `copy`, or `sha256\\n` for `sha256`.
5. Repeat the same POST. The artifact URIs must match. A plan with `outputFiles` and no `dataPlane` operations returns `422 authorized_data_plane_unbound` and no artifact.

`services/biomni-worker/test_authorized_data_plane.py` is the reference client.
