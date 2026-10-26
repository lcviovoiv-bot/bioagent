# V50 execution evidence

These checks use synthetic provider responses and synthetic prices. They do not
make paid calls, debit an application wallet, or establish current model prices.
`cloud-source-state.json` binds eight source/test files to the actual cloud run;
all hashes equal the candidate after explicit CRLF-to-LF normalization.

Reproduce from the repository root using installed Python 3 on Linux:

```sh
mkdir -p _tmp
cp docs/biomni-rebuild/evidence/v50-20261026/validation-driver.py _tmp/validate-v50-model.py
python3 -B _tmp/validate-v50-model.py
```

The driver's location under `_tmp` matters because it resolves the repository
as its parent. It selects the ledger, bridge, HTTP and fixed-destination broker
suites; the two recorded runs each passed 41 tests with no skips or failures.
SQLite state and synthetic capabilities live only in test-owned temporary
directories and are removed by test teardown.

Cloud source location:
`/opt/biogenius-acceptance-20261026/v50-model-tests-20261026/`. The transferred ZIP
contains only four worker modules, four test modules and the driver, not secrets
or production application files. The actual execution command was:

```sh
systemd-run --quiet --wait --collect --pipe \
  --unit=biogenius-v50-ledger-tests-20261026 \
  --property=DynamicUser=yes --property=PrivateTmp=yes \
  --property=NoNewPrivileges=yes --property=ProtectSystem=strict \
  --property=ProtectHome=yes --property=MemoryMax=256M \
  --property=CPUQuota=50% --property=TasksMax=48 --property=RuntimeMaxSec=90 \
  /usr/bin/python3 -B \
  /opt/biogenius-acceptance-20261026/v50-model-tests-20261026/_tmp/validate-v50-model.py
```

Unit names are historical identifiers; choose a fresh name for a new authorized
test. The captured unit state after the recorded run is inactive. The captured
production PID is only a point-in-time observation, not a durable assertion.

`wsl-tests.log` and `cloud-tests.log` preserve the test outputs. Scope, design
decision and remaining production gates are in R-008 of `research.md` and plan75.
