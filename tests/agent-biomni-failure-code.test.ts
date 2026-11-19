import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { a1FailureCode } from "../src/lib/agent/biomni/registry";

/**
 * Every code thrown as a machine code under src/lib/agent/runtime,
 * src/lib/agent/biomni and src/lib/hpc: `new Error("<code>")`, `fail("<code>")`,
 * `new KernelA1Error("<code>")` and the `code`-carrying custom Error classes.
 * 443 codes. If a scan adds one, add it here — this table is what keeps the
 * family list in registry.ts honest.
 */
const SCANNED_CODES = `
  a1_conversation_not_found a1_execute_body_empty a1_gcp_kms_signing_failed a1_kernel_configuration_unavailable a1_kernel_input_conversation_missing a1_kernel_input_empty a1_kernel_input_failed a1_kernel_input_name_invalid a1_kernel_input_too_large
  a1_kernel_stream_incomplete a1_kernel_timeout a1_kernel_transport_failed a1_kernel_turn_id_invalid a1_kms_receipt_alg_invalid a1_kms_receipt_binding_mismatch a1_kms_receipt_expired a1_kms_receipt_format_invalid a1_kms_receipt_key_expired
  a1_kms_receipt_key_inactive a1_kms_receipt_key_unknown a1_kms_receipt_not_yet_valid a1_kms_receipt_payload_invalid a1_kms_receipt_signature_invalid a1_kms_receipt_signing_failed a1_model_configuration_unavailable a1_model_policy_binding_invalid a1_model_policy_invalid
  a1_model_policy_unavailable a1_model_registration_binding_incomplete a1_model_registration_key_unavailable a1_model_registration_policy_hash_missing a1_model_registration_receipt_expired a1_model_registration_receipt_invalid a1_model_registration_receipt_mismatch a1_model_registration_receipt_revoked a1_model_registration_revocation_unavailable
  a1_model_registration_secret_weak a1_prestart_fenced a1_project_not_found a1_proposal_goal_invalid a1_registration_persisted_binding_invalid a1_run_closing a1_session_id_invalid a1_worker_configuration_unavailable a1_worker_token_invalid
  a1_worker_url_invalid aggregate_exceeded already_claimed approval_drift approval_input_metadata_changed approval_missing approved_budget_invalid approved_content_changed approved_content_invalid
  artifact_missing authority_json_invalid authority_transaction_unavailable bad_request binding_digest_invalid binding_invalid binding_mismatch biomni_gateway_removed budget_invalid
  busy cancel_revision_mismatch charge_approval_digest_mismatch charge_approval_snapshot_unproven charge_meter_invalid charge_overrun_unresolved charge_policy_invalid charge_policy_missing charge_policy_too_late
  client_disconnect clock_invalid close_authority_backing_unavailable close_binding_ambiguous close_evidence_invalid close_evidence_missing close_intent_missing close_inventory_integer_invalid close_inventory_missing
  close_job_binding_unknown close_job_missing close_payload_corrupt close_payload_mismatch close_runtime_binding_unknown close_schema_not_ready close_state_regression close_witness_untrusted closing_binding_invalid
  closing_dispatch_binding_invalid closing_inventory_invalid closing_inventory_schema_not_ready closing_request_invalid closing_seal_conflict closing_seal_invalid closing_seal_schema_not_ready config_invalid config_missing_or_ambiguous
  deadline delivery_archive_aborted delivery_archive_failed delivery_archive_pipes_missing digest_mismatch dispatch_authority_unconfigured dispatch_binding_conflict dispatch_binding_mismatch dispatch_binding_missing
  dispatch_clock_invalid dispatch_epoch_schema_not_ready dispatch_epoch_unavailable dispatch_holder_invalid dispatch_key_file_invalid dispatch_lease_invalid dispatch_mismatch dispatch_principal_invalid dispatch_request_digest_invalid
  dispatch_signing_key_mismatch dispatch_signing_key_unavailable dispatch_signing_key_window effect_admission_schema_not_ready effect_command_invalid effect_create_unconfirmed effect_observation_conflict effect_observation_invalid effect_slot_conflict
  effect_start_unconfirmed endpoint_invalid event_sequence_conflict evidence_binding_invalid evidence_missing_or_ambiguous exec_admission_schema_not_ready exec_approval_missing exec_command_invalid exec_deadline_expired
  exec_limits_invalid exec_manifest_invalid exec_payload_digest_invalid exec_policy_invalid exec_report_conflict exec_report_invalid exec_runtime_exceeds_approval exec_sequence_unavailable exec_slot_conflict
  exec_start_unconfirmed execution_active_or_unknown execution_snapshot_changed execution_snapshot_missing execution_ticket_invalid fields_invalid financial_admission_sealed financial_close_already_prepared financial_close_binding_ambiguous
  financial_close_binding_changed financial_close_current_authority_unavailable financial_close_evidence_conflict financial_close_evidence_invalid financial_close_extra_unique_index financial_close_funding_binding_invalid financial_close_grant_race financial_close_high_water_incomplete financial_close_inventory_changed
  financial_close_model_inventory_adapter_unavailable financial_close_model_observations_unavailable financial_close_obligations_pending financial_close_outbox_response_mismatch financial_close_policy_changed financial_close_proof_conflict financial_close_proof_required financial_close_request_invalid financial_close_schema_not_ready
  financial_close_seal_missing financial_close_started_grant_binding_mismatch financial_close_started_grant_binding_missing financial_close_state_invalid financial_close_target_conflict financial_close_terminal_race financial_close_transition_invalid financial_close_witness_binding_invalid financial_close_witness_changed
  financial_close_witness_conflict financial_prestart_outcome_unproven financial_terminal_outcome_binding_invalid financial_terminal_outcome_missing format_invalid funding_authority_unknown funding_completed_close_required funding_decision_binding_invalid funding_decision_conflict
  funding_decision_corrupt funding_decision_invalid funding_epoch_invalid funding_epoch_missing funding_epoch_unverified funding_freeze_evidence_invalid funding_no_funds_ineligible funding_not_approving funding_origin_binding_invalid
  funding_origin_missing funding_request_amount_mismatch funding_request_invalid funding_run_missing funding_schema_not_ready grant_binding_mismatch grant_missing grant_not_executable grant_not_issuable
  grant_not_started grant_schema_not_ready grant_transaction_scope_invalid guardian_approval_missing guardian_bootstrap_conflict guardian_bootstrap_missing guardian_bootstrap_schema_not_ready guardian_generation_mismatch guardian_lease_expired
  guardian_manifest_mismatch guardian_policy_mismatch guardian_projection_lease_invalid holder_mismatch http_failed identity_digest_invalid identity_invalid input_budget_exceeded input_evidence_changed
  input_invalid input_staging_adapter_unavailable input_staging_budget_exceeded input_staging_cross_owner input_staging_duplicate_id input_staging_hardlink input_staging_hash_changed input_staging_invalid_id input_staging_missing_id
  input_staging_path_invalid input_staging_size_changed input_staging_symlink input_staging_too_many_files inputs_invalid integer_invalid integrity integrity_mismatch invalid
  invalid_actual_usage invalid_artifact invalid_clock invalid_close_amount invalid_holder invalid_json invalid_lease_duration invalid_number invalid_persisted_integer
  invalid_runtime_id invalid_unicode invalid_value journal_binding_invalid json_invalid key_binding_invalid key_binding_mismatch key_inactive key_invalid
  key_unknown key_window_invalid kms_invalid legacy_bill_already_closed manifest_binding_mismatch manifest_invalid model_admission_binding_invalid model_admission_clock_invalid model_admission_conflict
  model_admission_denied model_admission_expired model_admission_policy_invalid model_admission_quarantined model_admission_registration_missing model_admission_sequence_unsupported model_admission_temp_schema_denied model_binding_invalid model_bootstrap_binding_invalid
  model_bootstrap_lease_expired model_bootstrap_policy_mismatch model_bootstrap_policy_missing model_changed model_deployment_pin_invalid model_deployment_pin_missing model_meter_close_unconfirmed model_meter_not_ready model_meter_required
  model_meter_revision_missing model_meter_unconfigured model_meter_usage_unavailable model_missing model_policy_changed model_policy_missing model_producer_policy_denied model_registration_conflict model_registration_invalid
  model_registration_lease_expired model_registration_missing model_registration_schema_not_ready model_report_denied model_request_digest_invalid model_request_schema_not_ready monitor_binding_invalid monitor_poll_invalid never_started_binding_invalid
  never_started_close_binding_invalid never_started_close_proof_invalid never_started_close_proof_missing never_started_execution_evidence never_started_freeze_unproven never_started_funding_binding_invalid never_started_funding_isolation_unproven never_started_funding_unknown never_started_ineligible
  never_started_invalid_cancellation_time never_started_invalid_clock never_started_race never_started_run_missing never_started_schema_not_ready never_started_wallet_mismatch nextflow_approved_bundle_changed nextflow_files_invalid nextflow_freeze_failed
  noncanonical_payload not_found organization_id_invalid other_revision_active outputs_invalid payload_invalid plan_input_binding_invalid plan_invalid plan_owner_invalid
  plan_params_invalid prestart_clock_invalid prestart_fence_conflict prestart_fence_corrupt prestart_fence_financial_proof_unavailable prestart_fence_invalid prestart_fence_schema_not_ready prestart_financial_close_exists prestart_inventory_invalid
  prestart_run_not_authorized pristine_unknown_usage_not_zero provenance_binding_invalid provenance_lease_invalid provenance_missing_or_invalid provenance_not_pristine provenance_recovery_denied provenance_run_missing provenance_schema_not_ready
  quota_close_binding_invalid quota_close_decision_exists_without_proof quota_close_execution_evidence quota_close_invalid_clock quota_close_job_race quota_close_replay_invalid quota_close_reservation_invalid quota_close_reservation_missing quota_close_reservation_race
  quota_close_run_ineligible quota_close_run_missing quota_close_run_race quota_close_schema_not_ready quota_close_window_invalid quota_close_window_race receipt_lease_invalid reference_mount_adapter_unavailable renew_denied
  resource_decision_approval_changed resource_decision_approval_invalid resource_decision_approval_mismatch resource_decision_approval_missing resource_decision_binding_invalid resource_decision_delivery_conflict resource_decision_invalid resource_decision_lease_lost resource_decision_not_prepared
  resource_decision_unknown_resource resources_exceed_approval response_invalid reviewed_input_hash_changed reviewed_input_invalid reviewed_input_path_invalid reviewed_input_requires_one_upload reviewed_input_scope_invalid reviewed_input_sequence_invalid
  reviewed_input_single_sequence_only reviewed_input_size_changed reviewed_input_symlink revision_provenance_changed revision_provenance_missing run_missing run_not_executable run_plan_changed runtime_approval_cancelled
  runtime_billing_job_missing runtime_binding_invalid runtime_binding_missing runtime_cancel_race_retry runtime_close_binding_required runtime_close_fenced runtime_close_payload_mismatch runtime_control_funding_outcome_unknown runtime_cost_ceiling_changed
  runtime_financial_binding_required runtime_funding_closed runtime_funding_epoch_mismatch runtime_funding_outcome_unknown runtime_funding_retry_scope_mismatch runtime_grant_denied runtime_outcome_registry_denied runtime_principal_denied runtime_principal_schema_not_ready
  runtime_requires_versioned_approval runtime_ticket_registry_invalid runtime_usage_billing_mismatch runtime_usage_billing_requires_biomni_gate schema_invalid schema_not_ready scientific_acknowledgements_invalid scientific_design_invalid sequence_conflict
  sequence_stale settlement_amount_conflict settlement_bill_not_open settlement_binding_invalid settlement_job_not_found settlement_organization_mismatch settlement_run_not_found signature_invalid snapshot_changed
  snapshot_invalid snapshot_missing started_effect_schema_not_ready storage_unavailable stored_integer_invalid sts_invalid terminal_conflict timeout too_large
  unsupported verification_required`.trim().split(/\s+/);

/**
 * `routeToA1Proposal` turns the caught value into the code the user sees, so
 * these cases are exactly what the layers behind that catch actually throw.
 */
describe("biomni / a1 failure code", () => {
  it("returns every scanned code verbatim", () => {
    assert.equal(SCANNED_CODES.length, 443);
    for (const code of SCANNED_CODES) {
      // Thrown the way the repo throws it: the message *is* the code.
      assert.equal(a1FailureCode(new Error(code)), code, code);
    }
  });

  it("keeps the codes a plan draft actually hits", () => {
    const onThePlanPath = [
      "a1_project_not_found", // a1-proposal.ts:146
      "a1_conversation_not_found", // a1-proposal.ts:148
      "a1_proposal_goal_invalid", // a1-proposal.ts:79,88
      "funding_epoch_unverified", // runtime-funding-context.ts:19,25,28,33
      "plan_input_binding_invalid", // run-spec.ts, store.ts — the attachment-binding failure
      "scientific_design_invalid", // preflight.ts:12-17
      "scientific_acknowledgements_invalid", // preflight.ts:8,21
      "nextflow_freeze_failed", // preflight.ts:29
      "nextflow_files_invalid", // preflight.ts:40
    ];
    for (const code of onThePlanPath) assert.equal(a1FailureCode(new Error(code)), code, code);
  });

  it("reads the code property and lets it win over the message", () => {
    assert.equal(a1FailureCode(Object.assign(new Error("Unique constraint failed"), { code: "P2002" })), "P2002");
    assert.equal(a1FailureCode(Object.assign(new Error("a1_project_not_found"), { code: "ECONNRESET" })), "unclassified");
  });

  it("keeps Prisma's P#### codes", () => {
    for (const code of ["P2002", "P1001", "P2025"]) assert.equal(a1FailureCode(Object.assign(new Error("prisma"), { code })), code, code);
  });

  it("separates a throw with no code from one carrying an unlisted family", () => {
    // No code at all: prose message, nothing machine-readable.
    const noCode = [
      new Error("connect ECONNRESET while reading the socket"),
      new Error(""),
      new Error("目标超出长度限制"),
      "a1_project_not_found", // a thrown string is not an Error, so no message
      { message: "a1_project_not_found" }, // a plain object is not an Error
      null,
      undefined,
    ];
    for (const thrown of noCode) assert.equal(a1FailureCode(thrown), "unknown", String(thrown));

    // A code was carried, but its family is not in the reviewed list.
    const unlisted = [
      new Error("ECONNRESET"), // system errno, not a repo code
      new Error("oauth_token_expired"), // third-party code shape, unlisted family
      new Error("vendor_specific_failure"),
      Object.assign(new Error("boom"), { code: "SQLITE_BUSY" }),
    ];
    for (const thrown of unlisted) assert.equal(a1FailureCode(thrown), "unclassified", String(thrown));
  });
});
