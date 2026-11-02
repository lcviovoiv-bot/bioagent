# Independent Model Broker (pre-production)

This directory is a **deployment template only**. It contains no real domain, token, API key, or KMS identity.

The broker is the separate service that owns provider credentials, signs A1 registration receipts, publishes `kid` metadata, answers revocation, and owns close/usage. The worker only receives a run-scoped capability and the controller token.

## Required infrastructure

- Linux host or VM, separate from the Worker host
- non-root service account `biogenius-broker`
- KMS or workload identity that injects the provider credential at runtime
- loopback-only listener (`127.0.0.1:18791`) behind a mutually authenticated gateway
- versioned `kid` metadata endpoint
- durable ledger directory with 0700 permissions
- no provider key or controller token in Git, images, shell history, or chat

## Files

- `broker.service`: systemd unit template
- `broker.env.example`: controller-token and path placeholders
- `provider.json.example`: provider config shape; values are injected, never committed
- `context-limits.example.json`: operator-verified provider input ceilings

## Install outline

1. Create the service account and directories:
   - `/etc/biogenius-broker` (0700, root)
   - `/var/lib/biogenius-broker` (0700, `biogenius-broker`)
   - `/run/credentials/biogenius-broker` (systemd credentials)
2. Inject `provider.json` through KMS/workload identity into the credentials directory with mode 0400 and one link.
3. Put the controller token in a root-owned 0400 environment file; not in this directory.
4. Install `broker.service`, then `systemctl daemon-reload && systemctl enable --now biogenius-broker`.
5. Verify:
   - process runs as `biogenius-broker`
   - listener is loopback only
   - `/healthz` or equivalent controller probe is authenticated
   - `kid` metadata is versioned and signed
   - close/usage routes are disabled until the controller token is configured

## OIDC issuer (preprod, default-off)

The preprod gateway can publish OIDC discovery and JWKS for the existing
Workload Identity Federation provider
(`https://broker-preprod.bioagent.cloud`). Nothing is served until an
owner-only P-256 key is installed. Subject-token mint is not on the public
nginx routes. See `docs/biomni-rebuild/next/BROKER_OIDC_ISSUER_20261030.md`.

## Contract

The canonical API contract and gap matrix is `docs/biomni-rebuild/production-plan-20261030/next/BROKER_INTERFACE_CONTRACT_20261030.md`. This template does not claim that any endpoint exists.

## Safety

- No real secrets are present.
- The unit keeps `NoNewPrivileges=yes`, `ProtectSystem=strict`, `ProtectHome=yes`, `PrivateTmp=yes`, and a read-only root.
- `provider.json` is read only from the systemd credentials directory.
- The service must fail closed when the credential, controller token, or `kid` metadata is missing.
