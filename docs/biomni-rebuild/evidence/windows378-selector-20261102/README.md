# Windows 378 experimental Docker selector evidence

The selector is default-off and normal service startup does not register a backend. The executor operates only an operator-provided fixture, and always reports an unknown outcome. It does not execute real Biomni A1, deliver approved inputs, publish artifacts, prove A1 cleanup, or enforce aggregate resources. Do not enable it in production.

The real local Docker tests exercised a fixed synthetic image, not a scientific image. Selector common preflight dependencies were mocked, including source lock, R and broker checks. Execution and cancellation both reached the same backend and removed the fixture container, but A1 cleanup proof remains unknown. The executor smoke also covers exit 0, nonzero exit, cancellation and a simulated lost create response; it is not a daemon outage or restart test. No model provider was contacted.

On Windows, selector tests passed 8/8 and executor tests 7/7. Review the JSON files for the exact scope and outcomes. Production use requires actual A1 integration, trusted gates, broker transport and usage settlement, input/artifact isolation, resource and cleanup proof, and restart recovery.
