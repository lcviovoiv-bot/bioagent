# Exact baseline mapping

Target commit: `f73a15fd7693d48b4612104fcf96a9c8655fc3e6`
Tree: `94b294b8494edf3cf16c77a32750d93dccc8531c`
Current PR437 head observed: `f73a15fd7693d48b4612104fcf96a9c8655fc3e6`

Snapshot source files: 120; exact=75; different=38; absent on target=7.
No frozen source files were changed. Comparison uses Git blob SHA1 over exact bytes, not filesystem SHA alone. LF-normalized hashes are recorded separately and never promoted to exact matches.

## Snapshot differences / missing
- `services/biomni-worker/a1_approval_snapshot.py`: different; snapshot `5742b95298e80eec3e1cc154cec332812c4b50cb`, target `facbc1b7473a2b0175cdb1624118a9d8ce1160c8`.
- `services/biomni-worker/a1_docker_deadline_stream.py`: different; snapshot `9cf697e262d51754078bfab46a31c84d0f735d77`, target `56665d07f60bcfca2c4bd5324060f6ad22418cbf`.
- `services/biomni-worker/a1_docker_grant_binding.py`: different; snapshot `5c126645dc2e7837130e059b4cb4ad85a93b33c6`, target `04217475c496f8adb7a3d8b3dce98a75fea464a0`.
- `services/biomni-worker/a1_docker_input_stream.py`: different; snapshot `cf9cd56575e3a53933e283cc729370d8295191d8`, target `8a93939f3fd3b8f18380ebff391fcb1f3aaeb005`.
- `services/biomni-worker/a1_docker_watchdog.py`: different; snapshot `26948b28157d674aefa56bfaae9099d20710c5c5`, target `e1714c8300543be17a4ae2d162b764d587f3e4a1`.
- `services/biomni-worker/a1_execution_ticket_v2.py`: different; snapshot `71e4f00d4971f6b8961a6f259fbcf33b97958806`, target `5bb988be525d9c8b3ad98cae708ccd1ce300be79`.
- `services/biomni-worker/docker/production/a1-payload`: missing_on_pr437; snapshot `d2897dc2fca0a5cdb4554aa6e734dd9b8b89d910`, target `None`.
- `services/biomni-worker/docker/production/Dockerfile`: missing_on_pr437; snapshot `c3ab8a92451eea5021e7eeab4ad6fef7437bd14c`, target `None`.
- `services/biomni-worker/docker/production/README.md`: missing_on_pr437; snapshot `ad61ffa7bfc24cf0da1dfe9c3af01597b8279d25`, target `None`.
- `services/biomni-worker/rpc_server.py`: different; snapshot `dbca1844e611028599ad2c005932b1a6d40253ab`, target `9e3080730c75e34782a2eeed931ece58680ecf80`.
- `services/biomni-worker/test_rpc.py`: different; snapshot `a2460425bb85d3e7209f443283c34b892634371a`, target `1ce40723e640bc385063869ccb6c142c9e7f59f5`.
- `tests/test_a1_approval_snapshot.py`: different; snapshot `a06cc997a076ee2f0dc2372a5d2a50b7cefc6ebf`, target `44ecc3370d5f27924d2c126e5ccfa113cacd2692`.
- `tests/test_a1_docker_deadline_stream.py`: different; snapshot `a0dbc978bf938c511b06850181cac53f23d0e6ac`, target `70694ae039476fd8b1ca1e02e9de7ce8f1b2f45a`.
- `tests/test_a1_docker_grant_binding.py`: different; snapshot `a9c193219a0ae8955ecc2ff1d892bd8307cef149`, target `52a3d2f3b6364e8d9db5f0456e2d41e850825af6`.
- `tests/test_a1_docker_input_stream.py`: different; snapshot `4c881ac5ef3e24fdc04934c105efcbf2454fdc27`, target `3e5dfdd3ad3b2e1b7e5319be8ba7f5083282fdce`.
- `tests/test_a1_docker_selector.py`: different; snapshot `b0f750497303bbac0c26633746439f1e90e184cc`, target `9b4549455cdaf314ea3560f25bff0f8c5f181864`.
- `tests/test_a1_docker_watchdog.py`: different; snapshot `ba0ca56df8d01f0a775aa902476df4fa560eae14`, target `1a224448895c04dc9fc15d501e39317d6d7dda32`.
- `tests/test_a1_execution_ticket_v2.py`: different; snapshot `e056f39c88781e7a8ecfe775d086755b3b4c5b69`, target `ef61ed37487e18bb057cfcfa0183f70c255c7240`.
- `tests/test_a1_online_grant_gate.py`: different; snapshot `1c38e01330dd81d5da6bc6c1c48e80ec6f925a83`, target `4bdf00ee07e5383fbe4fb3c0d68b9d8b3c44a900`.
- `scripts/a1_docker_orphan_smoke.py`: different; snapshot `4b031cada5ac3ebe592df14d507c53ebb4bff576`, target `8994aeedd9113056e75ae7783d58f8ed3f785ec7`.
- `scripts/a1_docker_selector_smoke.py`: different; snapshot `dff1c0723b0ab8a49c2056fd67619b94a7d4c43b`, target `bde7b25a5b379dec164871af860253a7c656756e`.
- `scripts/a1_docker_watchdog_smoke.py`: different; snapshot `6a6f2fdcd2af5e9eda58a98b378fd3e401c42473`, target `73ef9b421135a16e4c480df8cc41712bbb160178`.
- `scripts/a1_input_stream_docker_smoke.py`: different; snapshot `fdadab35973d09b34e8755563d30ea06dea09520`, target `8096483421219cfd1813eca17143ba45708c4b46`.
- `docs/biomni-rebuild/evidence/windows378-approval-snapshot-20261102/generate-node-vector-378.ts`: different; snapshot `76da8e6a35a4b693787a2cf1e6b005ddd4e172f9`, target `88ea5b9da3124a025da19fc19bc2c666a6318ab8`.
- `docs/biomni-rebuild/evidence/windows378-approval-snapshot-20261102/README.md`: different; snapshot `17f753efe146564e9d6e2574380ccd82d337f3b3`, target `fcaa511a9e936f20507e9d2e3d1a0ba4311bdfb1`.
- `docs/biomni-rebuild/evidence/windows378-baeg2-20261102/README.md`: different; snapshot `bf370d2cc26022db2bca69dea1a9bb2565ae66d4`, target `a5e6f71b0aea38ba6fee03b1a5375d20d0c5fdb7`.
- `docs/biomni-rebuild/evidence/windows378-deadline-a1-20261102/fd-reader-probe.py`: different; snapshot `ad1e1f2d8220ca616781a54bb8ec81fb5cd7805c`, target `662a3a7f0e80de4030c224a4dc173b1b8dee1e03`.
- `docs/biomni-rebuild/evidence/windows378-deadline-a1-20261102/fd-reader-runner-378.py`: different; snapshot `3f06c8a21ddfdd82a3a818d4789925ed6bb07367`, target `a2f0160afb82e1d8bc2115f61c728c644b385030`.
- `docs/biomni-rebuild/evidence/windows378-deadline-a1-20261102/README.md`: different; snapshot `8135e10e281b9b60ca44a549d3327a6eea2ca98b`, target `a70fbd269263e2b2becc100b258de8da551ac20a`.
- `docs/biomni-rebuild/evidence/windows378-deadline-a1-20261102/watchdog-design-proposed.md`: different; snapshot `d3dd49acb53ed2e6588cf5db9575495b0e781918`, target `7201e6ed63a7b0c7b6aef8d69fbc1417a399988a`.
- `docs/biomni-rebuild/evidence/windows378-input-stream-20261102/approval-contract-proposed.md`: different; snapshot `334c8b29e145d217e4d549a30f58128e47ca413e`, target `a562695ef7a8ed51748993379a2e7cd9fc19e972`.
- `docs/biomni-rebuild/evidence/windows378-input-stream-20261102/README.md`: different; snapshot `d5a0ca5e758ecc505a17f02b574ecf841e8acecc`, target `0b491e2a341009834bb3666cb4f1d25d48975b3e`.
- `docs/biomni-rebuild/evidence/windows378-input-stream-20261102/synthetic-docker-stream.json`: different; snapshot `6b981b2e41518dbf7d1712b9fe18e7a9c7c0e685`, target `4c7a37704af2ad31999c60c7ea58e932e9e2c5de`.
- `docs/biomni-rebuild/evidence/windows378-online-grant-contract-20261102/python-online-grant-contract-proposed.md`: different; snapshot `20f91932c8d4d2424505748390bc9b734758d3ae`, target `28a75c28a216ec78b2fc7a2ad00ecbeb1fb6dd07`.
- `docs/biomni-rebuild/evidence/windows378-online-grant-contract-20261102/README.md`: different; snapshot `c1a10210c21fccd69815928393512f8dd67094e5`, target `9f508ff411baf2f71b9d023938fc3c21ce9f630e`.
- `docs/biomni-rebuild/evidence/windows378-orphan-20261102/orphan-fixture.json`: different; snapshot `fce8f9d177092f254a573a88e4aa2c4965ac1583`, target `b6132aab3c6a416a8178d5a3bcc66541df5a513e`.
- `docs/biomni-rebuild/evidence/windows378-orphan-20261102/payload-image-plan-proposed.md`: different; snapshot `6630ca003676278eaf6fb127518a7bf95a0cdc98`, target `8671620d6e9af66c0fd5cb78f67edf91e6c35a4f`.
- `docs/biomni-rebuild/evidence/windows378-orphan-20261102/README.md`: different; snapshot `bdc7792a42312464204f08df8cc9ea0aff8a4fcf`, target `bca99dfa6e803f8afd079821161f38c17c5118bc`.
- `docs/biomni-rebuild/evidence/windows378-payload-candidate-20261102/context.json`: missing_on_pr437; snapshot `8f6f654f38f8db92df8048eec5d3436e1d1e7053`, target `None`.
- `docs/biomni-rebuild/evidence/windows378-payload-candidate-20261102/README.md`: missing_on_pr437; snapshot `7c91768ba04d5d4aac196feeaaadb043b2cf9bfc`, target `None`.
- `docs/biomni-rebuild/evidence/windows378-payload-candidate-20261102/smoke-378.py`: missing_on_pr437; snapshot `2108dcea1f41a6a5d5497d30c71d0a008e6277ae`, target `None`.
- `docs/biomni-rebuild/evidence/windows378-payload-candidate-20261102/smoke.json`: missing_on_pr437; snapshot `9b67664505c120e683de943cfdff9dd7d7e4d118`, target `None`.
- `docs/biomni-rebuild/evidence/windows378-watchdog-20261102/cancel.json`: different; snapshot `f621501201cf07767c50448df47d34d2ee68466b`, target `1b9b4d80965f6a59d7df917806740955a381e5a2`.
- `docs/biomni-rebuild/evidence/windows378-watchdog-20261102/expired.json`: different; snapshot `19c51e9589cbe37e8d4cba751f628c6ff87685cb`, target `7f8f663088d7c84c487ea6bce01cf5b479ab848f`.
- `docs/biomni-rebuild/evidence/windows378-watchdog-20261102/README.md`: different; snapshot `622ae31b79cd2350d3fb702e03f14123ae9af111`, target `9481d800e536d386b3e03a1d74926ab1bf8d44db`.

## Frozen Node files crossing the snapshot
- `services/biomni-worker/worker.ts`: Node vs target different; local snapshot differs=True; Node `0afb3d89ae5d0bbebf77759b84dbd9abe306b87d`, snapshot `eea4cd465ac735d6e22c411e23e7bfca4da309d4`, target `eea4cd465ac735d6e22c411e23e7bfca4da309d4`.
- `services/biomni-worker/adapter.ts`: Node vs target different; local snapshot differs=True; Node `bbf1abf23a0fc9dd0e14a84c61b03279aa2bf23b`, snapshot `2d9c522e925032d934972c41d827ecbacef8cc46`, target `2d9c522e925032d934972c41d827ecbacef8cc46`.

## Integration rule
Use the exact target tree as baseline; apply reviewed Node files as an explicit patch. Do not overlay the whole older guardian snapshot. For a differing shared path, inspect the target blob and combine changes; never overwrite one side with the other. Missing-on-target local modules are unpublished at this exact commit and require explicit inclusion/review. All exact and missing records are in baseline-mapping.json.
