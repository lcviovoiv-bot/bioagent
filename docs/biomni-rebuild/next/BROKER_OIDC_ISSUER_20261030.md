# Broker OIDC issuer for preprod Workload Identity Federation

Date: 2026-10-30. Product owner 刘畅 decided the broker is the OIDC issuer for
the provider that already exists. This document is the operator contract for
that decision. It does not grant IAM, call Security Token Service, or turn A1 on.

## Agreed identifiers

Do not introduce a second issuer URL. The live provider is:

| Field | Value |
| --- | --- |
| Issuer (`iss`, discovery `issuer`) | `https://broker-preprod.bioagent.cloud` |
| JWKS | `https://broker-preprod.bioagent.cloud/.well-known/jwks.json` |
| Pool | `biogenius-preprod` |
| Provider | `broker-runtime` |
| Project number | `81413412308` |
| Attribute mapping | `google.subject=assertion.sub` |
| JWT `aud` | `https://iam.googleapis.com/projects/81413412308/locations/global/workloadIdentityPools/biogenius-preprod/providers/broker-runtime` |
| STS token-exchange `audience` | `//iam.googleapis.com/projects/81413412308/locations/global/workloadIdentityPools/biogenius-preprod/providers/broker-runtime` |

The JWT `aud` and the STS audience are different strings. The issuer puts only
the `https://iam.googleapis.com/...` value in the token. `createWifKmsSigner`
in `src/lib/agent/runtime/a1-gcp-kms-signer.ts` sends the schemeless
`//iam.googleapis.com/...` value to `https://sts.googleapis.com/v1/token`.
Setting `BROKER_WIF_AUDIENCE` to the schemeless form disables the issuer.

Receipt CryptoKey, informational only, not read by the issuer:

`projects/biogenius-preprod/locations/global/keyRings/a1/cryptoKeys/receipt`

That key must not sign OIDC tokens. Signing an identity with the same key the
identity is meant to reach would make the KMS credential depend on itself.

## What is served

The Python process `services/biomni-worker/ledgered_broker_http.py` (loopback
`127.0.0.1:18791`) serves three paths when configured:

- `GET /.well-known/openid-configuration` is public. `response_types_supported`
  is only `id_token`, which is why the document has no `token_endpoint`.
  `authorization_endpoint` is `https://broker-preprod.bioagent.cloud/oidc/authorize`
  and intentionally returns 404. Workload Identity Federation does not call it.
  Do not implement an interactive authorize or token endpoint on that URL.
- `GET /.well-known/jwks.json` publishes P-256 public keys (`ES256`) only.
- `POST /internal/oidc/token` mints a JWT. It is not listed in the discovery
  document.

`deploy/broker/nginx-broker-preprod.conf` proxies only the two `/.well-known/`
GET routes. `location = /internal/oidc/token` and `location /internal/` return
404. The public 443 listener, if it is a separate vhost, must forward those two
GET routes to this gateway and must not forward `/internal/` or `/oidc/`.

Discovery stays 404 until `BROKER_OIDC_ISSUER` is exactly the issuer above and
the signing key file loads. The model-broker routes keep working either way.
A1 remains default-off. This code does not import the TypeScript signer and
does not call Google.

## Environment

Names only. Values for the key and the mint token come from files outside the
repository.

| Variable | Role |
| --- | --- |
| `BROKER_OIDC_ISSUER` | Must be exactly `https://broker-preprod.bioagent.cloud`, or the issuer stays off. |
| `BROKER_OIDC_SIGNING_KEY_FILE` | Absolute path of the PKCS8 P-256 private key. Mode `0400` or `0600`, owner = service uid, one hard link, not a symlink. Parent directory must not be group- or world-writable. |
| `BROKER_OIDC_SIGNING_KID` | `kid` placed in the JWT header and JWKS. Example: `broker-preprod-1`. |
| `BROKER_WIF_AUDIENCE` | Optional. If set, it must equal the JWT `aud` above. |
| `BROKER_OIDC_SUBJECT` | Required for mint. Fixed `sub`. Not taken from the request. Example: `broker-preprod-runtime`. Pattern: `[A-Za-z0-9][A-Za-z0-9._:-]{0,127}`. |
| `BROKER_OIDC_TOKEN_TTL_SECONDS` | Optional, default 300, allowed 60–600. The offline signer rejects lifetimes over 600 seconds. |
| `BROKER_OIDC_MINT_TOKEN_FILE` | Required for the HTTP mint path. Separate from `BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN`. Same file rules as the signing key. Contents: one token, 32–256 characters from `A-Za-z0-9._~+/=-`, optional single trailing newline. |
| `BROKER_OIDC_PREVIOUS_PUBLIC_KEY_FILE` | Optional SPKI public PEM published during rotation. Must be paired with `BROKER_OIDC_PREVIOUS_KID`. A private PEM is rejected. |
| `BROKER_OIDC_TOKEN_SINK_DIR` | Optional directory for `broker_oidc.py --write-token` when the file is not under `/run/<service-owned-dir>`. The directory must be owned by the service uid and not group- or world-writable. `/` and a world-writable `/tmp` are rejected. |

`BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN` still gates run close. It does not mint
WIF tokens. A bad or missing mint-token file turns mint off and leaves
discovery up. An invalid issuer, audience, kid, subject, TTL, signing key, or
previous-key pair turns discovery and mint off together.

The signing key and mint token are read on each request. Paths and kid values
come from the process environment, so changing those still needs a restart.
Replacing bytes in an already-configured key path is picked up without a
restart; do that only as part of the rotation sequence below.

## Generate a signing key

Run as `biogenius-broker`. Do not pass the key on a command line that records
arguments, and do not commit the PEM.

```sh
install -d -m 0755 -o root -g root /run/secrets
install -d -m 0755 -o biogenius-broker -g biogenius-broker /run/biogenius-broker
sudo -u biogenius-broker openssl genpkey -algorithm EC \
  -pkeyopt ec_paramgen_curve:P-256 \
  -out /run/secrets/broker-oidc-signing-key.pem
sudo chown biogenius-broker:biogenius-broker /run/secrets/broker-oidc-signing-key.pem
sudo chmod 0400 /run/secrets/broker-oidc-signing-key.pem
```

`/run/secrets` may be root-owned mode `0755`. The key file itself must be owned
by the service account. Generate the mint token the same way (mode `0400`,
service owner, 32 or more characters from the alphabet above) at
`/run/secrets/broker-oidc-mint-token`. `ProtectSystem=strict` still allows
reading `/run`. Do not add a `LoadCredential=` line for a file that is not
installed; systemd will refuse to start the unit.

Clock skew: `iat`/`nbf` are the local Unix time. The host needs NTP. Default
lifetime is 300 seconds so a few seconds of skew still leaves a token Google
and the offline signer will accept.

## Mint

Two local methods. Neither is reachable through the public gateway.

1. Service-user CLI. Possession of the signing key is the capability, so this
   does not ask for the mint token. It writes the JWT to a mode-`0600` file and
   does not print it. There is no `--subject` flag.

```sh
sudo -u biogenius-broker python3 /opt/biogenius/services/biomni-worker/broker_oidc.py \
  --write-token /run/biogenius-broker/wif-subject-token
```

The parent directory must be owned by `biogenius-broker` and not group- or
world-writable (`RuntimeDirectory=biogenius-broker` with
`RuntimeDirectoryMode=0755` qualifies). The file is one JWT plus a newline.
The TypeScript `subjectToken` callback must strip the newline. Refresh before
`exp`. Delete the file on service stop.

2. Loopback HTTP, for an agent that must not read the signing key. Call
   `127.0.0.1:18791` directly. Do not use the public hostname: nginx returns
   404, and the process rejects `X-Forwarded-For`, `X-Forwarded-Proto`,
   `X-Forwarded-Host`, `Forwarded`, and `X-Real-IP`. An empty body is required;
   a JSON `sub` is rejected. The run-close controller token is rejected.

```sh
curl --silent --show-error --fail --noproxy '*' \
  -X POST \
  -H "Authorization: Bearer $(< /run/secrets/broker-oidc-mint-token)" \
  http://127.0.0.1:18791/internal/oidc/token
```

`curl` puts the bearer token in the process list. Prefer the CLI when the
agent runs as `biogenius-broker`. Do not log either command's output. A stolen
JWT works until `exp` (at most 600 seconds). There is no `jti` denylist in
this change.

The HTTP success body is
`{"expires_in":300,"issued_token_type":"urn:ietf:params:oauth:token-type:jwt","token":"<jwt>","token_type":"Bearer"}`
with `Cache-Control: no-store`. Claims are `iss`, `aud`, `sub`, `iat`, `nbf`,
`exp`, `jti`. The header is `alg=ES256`, `typ=JWT`, `kid=<configured>`, and
there is no `crit`.

## Rotation

1. Generate `broker-preprod-2` the same way, at a new path, still mode `0400`.
2. Export the current public key (this file is public material, but keep the
   same owner-only mode so it cannot be swapped):

```sh
sudo -u biogenius-broker openssl pkey \
  -in /run/secrets/broker-oidc-signing-key.pem -pubout \
  -out /run/secrets/broker-oidc-previous-public.pem
sudo chmod 0400 /run/secrets/broker-oidc-previous-public.pem
```

3. Restart the broker with `BROKER_OIDC_SIGNING_KEY_FILE` and
   `BROKER_OIDC_SIGNING_KID=broker-preprod-2`, plus
   `BROKER_OIDC_PREVIOUS_PUBLIC_KEY_FILE` and
   `BROKER_OIDC_PREVIOUS_KID=broker-preprod-1`. New tokens use kid
   `broker-preprod-2`. JWKS lists both public keys. Outstanding tokens remain
   verifiable until they expire.
4. Wait at least the token TTL and a conservative hour for Google's JWKS cache
   (the response asks for `max-age=300`; Google may cache longer). Then remove
   the previous variables and restart. Shred the retired private key.

A configured previous key that fails its file checks disables discovery until
it is fixed or removed. Unset it to publish only the active key.

## Plug into STS, then KMS

Still default-off. No binding is created here.

1. Confirm public discovery and JWKS:

```sh
curl --silent --show-error --fail \
  https://broker-preprod.bioagent.cloud/.well-known/openid-configuration
curl --silent --show-error --fail \
  https://broker-preprod.bioagent.cloud/.well-known/jwks.json
```

`issuer` is the broker origin, `jwks_uri` is the JWKS URL above,
`id_token_signing_alg_values_supported` is `["ES256"]`, and `sub` is listed in
`claims_supported`.

2. Negative check, from outside the host and from the host via the public name.
   Both must be non-200 and must not return a JWT:

```sh
curl --silent --show-error -o /tmp/oidc-mint-body -w '%{http_code}\n' \
  -X POST https://broker-preprod.bioagent.cloud/internal/oidc/token
```

The gateway template answers 404 without proxying. Delete `/tmp/oidc-mint-body`
if the response is unexpected.

3. Mint on loopback with method 1 or 2. The `subjectToken` callback passed to
   `createWifKmsSigner` reads that JWT. Configure the signer with:

- `oidcIssuer`: `https://broker-preprod.bioagent.cloud`
- `oidcAudience`: the `https://iam.googleapis.com/...` audience
- `oidcSubject`: the same value as `BROKER_OIDC_SUBJECT`
- `stsAudience`: the `//iam.googleapis.com/...` audience
- `keyVersion`: a specific CryptoKeyVersion of the receipt key, plus the pinned
  P-256 public key of that version

4. A later, reviewed IAM change may bind
   `principal://iam.googleapis.com/projects/81413412308/locations/global/workloadIdentityPools/biogenius-preprod/subject/SUBJECT`
   to `roles/cloudkms.signerVerifier` on the receipt key only. Do that in a
   separate change. Do not grant a broader role, do not create a service-account
   key, and do not use GitHub Actions OIDC as this daemon's identity.

The offline signer already checks `iss`, `aud`, `sub`, `ES256`/`RS256`, and a
maximum 600-second lifetime before it calls STS. Google STS, not that local
check, authenticates the signature via this JWKS.

## Verification in this repo

```sh
python3 -m unittest tests.test_broker_oidc tests.test_ledgered_broker_http -v
```

CI installs `services/biomni-worker/requirements-broker-oidc.txt` and runs
`tests/test_broker_oidc.py` with the broker contract job. Local success is not
a live STS exchange.

## Not claimed

- Google has fetched this discovery document from the deployed host.
- An IAM binding or KMS sign permission exists.
- The preprod nginx process has been reloaded.
- A1, the receipt signer, or a real STS call is enabled.
- A stolen JWT is revoked before `exp`.
