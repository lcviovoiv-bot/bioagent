# Original integration fixture correction

Initial PR430 head3477e93fc525064c7a52e6c5ff173b5406fb669f run41385143764: Linux contracts succeeded; Node tsc and the new 41-test authorization step passed, but original integration suite had 294 pass / 2 fail. Both failures were old A1 approval fixtures lacking the newly mandatory operator execution policy, yielding a1_execution_policy_config_missing_or_ambiguous.

Only test fixtures are amended. The policy remains mandatory and product code is unchanged. Synthetic pinned images and bounded resources are installed solely into owned test databases. Existing assertions about approved resources, staging and rejected real dispatch remain intact. This is no production image, provider call or production configuration. Original failed CI output is preserved alongside targeted regression evidence; replacement exact-head CI must pass separately.
