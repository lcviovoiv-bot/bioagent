import { isTargetCaptured, type AppQueryIndex } from "./app-bridge";

/**
 * 逐字节复制自复刻 bundle `public/bioagent-apps/atlas/index-ClxJF_0i.js` 的常量 `NC`：
 * 靶点档案页把 `:'slug'` 占位替换成基因符号（bundle 内 `sy()`：先做标识符校验，
 * 再把单引号转义成两个）后作为 `app.query` 的 SQL 发给父窗口。
 *
 * 为什么要复制这份 14 KB 的模板，而不是用索引路径里的符号（`p/APP-xxxx.json`）：
 * 父桥判定「是否已采集」用的是 `fnv1a32(normalizeAppSql(sql))` 与索引的 `hash` 比对，
 * 路径里的符号只是命名，不参与匹配。两条口径若各自实现，一旦 bundle 的 SQL 改版
 * （加一个字段、改一处注释）就会出现「行上标已采集、点进去却报未采集」的自相矛盾。
 * 复制模板 + 复用同一个 `isTargetCaptured`，才能保证标注与点击同源。
 *
 * 漂移检测由 `tests/atlas-target-availability.test.ts` 承担：它用产线
 * `app-query-index.json` 里的 len/hash 复算 APP 与 PSEN1，模板一旦与 bundle 不一致就失败。
 * 换 bundle 时**只改这一处**，别在调用方另写替换逻辑。
 */
const PROFILE_SQL_TEMPLATE = `-- A target profile uses only the normalized scientific records in
-- Exact gene symbols take precedence; an ambiguous synonym has no selected target.
WITH exact_match AS (
  SELECT t.id
  FROM targets t
  WHERE upper(t.gene_symbol) = upper(:'slug')
), candidate_ids AS (
  SELECT id FROM exact_match
  UNION ALL
  SELECT t.id
  FROM targets t
  WHERE NOT EXISTS (SELECT 1 FROM exact_match)
    AND EXISTS (
      SELECT 1 FROM unnest(t.synonyms) AS synonym(symbol)
      WHERE upper(synonym.symbol) = upper(:'slug')
    )
), selected AS (
  SELECT t.*
  FROM targets t
  JOIN candidate_ids c ON c.id = t.id
  WHERE (SELECT count(*) FROM candidate_ids) = 1
), selected_assets AS MATERIALIZED (
  SELECT e.*
  FROM asset_evidence e
  JOIN selected t ON t.id = e.target_id
  WHERE e.evidence_origin IS DISTINCT FROM 'published_clinical_candidate_target'
    AND e.evidence_origin IS DISTINCT FROM 'published_clinical_candidate_indication'
), linked_assets AS MATERIALIZED (
  SELECT a.*
  FROM therapeutic_assets a
  JOIN (SELECT DISTINCT e.asset_id FROM selected_assets e) ids ON ids.asset_id = a.id
), linked_trial_ids AS MATERIALIZED (
  SELECT unnest(e.trial_ids) AS id FROM selected_assets e
  UNION
  SELECT c.id
  FROM clinical_trials c
  JOIN (
    SELECT DISTINCT unnest(a.nct_ids) AS nct_id FROM linked_assets a
  ) nct ON nct.nct_id = c.nct_id
), selected_trials AS (
  SELECT c.*
  FROM clinical_trials c
  JOIN linked_trial_ids ids ON ids.id = c.id
)
SELECT coalesce((
  SELECT jsonb_build_object(
    'target', to_jsonb(t) - ARRAY['competition_landscape','citation_literature_labels','citation_gap_labels','citation_gap_references',
      'gene_burden_details','gene_burden_source_release','gene_burden_source_acquired_date','gene_burden_source_sha256','competition_details','competition_source_release','competition_source_sha256','competition_loaded_at','competition_baseline_details','competition_baseline_presentation','competition_baseline_method_version','competition_baseline_source_sha256','competition_baseline_loaded_at','competition_acquired_details','competition_acquired_presentation','competition_acquired_source_release','competition_acquired_source_sha256','competition_acquired_loaded_at','competition_review_source_release','competition_review_source_sha256','competition_review_reviewed_at','competition_attempt_status','competition_attempt_run_id','competition_attempt_attempted_at','competition_attempt_error_code','competition_attempt_source_release','competition_attempt_source_sha256'],
    'competition_landscape', nullif(to_jsonb(t)->'competition_landscape','null'::jsonb) - 'mapping_audit',
    'competition_reviewed', nullif(to_jsonb(t)->'competition_review_source_release','null'::jsonb) IS NOT NULL,
    -- Only the attempt status is shown; run identifiers and error codes stay in the database.
    'competition_attempt', CASE WHEN nullif(to_jsonb(t)->'competition_attempt_status','null'::jsonb) IS NOT NULL THEN jsonb_build_object(
      'status',to_jsonb(t)->'competition_attempt_status') END,
    'competition', nullif(to_jsonb(t)->'competition_details','null'::jsonb) || jsonb_build_object('source_release',to_jsonb(t)->'competition_source_release','source_sha256',to_jsonb(t)->'competition_source_sha256'),
    'gene_burden', t.gene_burden_details,
    'citations', CASE WHEN t.citation_literature_labels IS NOT NULL THEN jsonb_build_object(
      'literature_labels', t.citation_literature_labels, 'gap_labels', t.citation_gap_labels,
      'gap_references', t.citation_gap_references) END,
    'artwork', (SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'target_id',a.target_id,
      'disease_id',a.disease_id,'indication',a.indication,'src',a.src,'image_sha256',a.image_sha256,
      'evidence_fingerprint',a.evidence_fingerprint,'assessment_status',a.assessment_status,
      'assessment_reason',a.assessment_reason,'provenance',a.provenance,'composition',nullif(to_jsonb(a)->'composition','null'::jsonb),'requires_composition',coalesce((to_jsonb(a)->>'requires_composition')::boolean,false)) ORDER BY a.indication,a.src),'[]'::jsonb)
      FROM target_annotations a
      JOIN target_disease_profiles p ON p.target_id=a.target_id AND p.disease_id=a.disease_id
      -- Owner decision D24 (2026-09-26): an unreviewed image without a recorded problem is served,
      -- unlabeled; a reviewed image only while bound to the placement's current direction evidence.
      -- withheld_policy, withheld_claim and retired rows are never served.
      WHERE a.target_id=t.id AND a.annotation_kind='artwork'
      AND ((NOT coalesce((to_jsonb(a)->>'requires_composition')::boolean,false) AND nullif(to_jsonb(a)->'composition','null'::jsonb) IS NULL) OR (
        nullif(to_jsonb(a)->'composition','null'::jsonb) IS NOT NULL
        AND nullif(to_jsonb(a)->'composition','null'::jsonb)->>'image_sha256'=a.image_sha256
        AND nullif(to_jsonb(a)->'composition','null'::jsonb)->>'version'='1'
        AND nullif(to_jsonb(a)->'composition','null'::jsonb)->>'required'='true'
        AND CASE WHEN jsonb_typeof(nullif(to_jsonb(a)->'composition','null'::jsonb)->'panels')='array'
          THEN jsonb_array_length(nullif(to_jsonb(a)->'composition','null'::jsonb)->'panels')=3 ELSE false END))
      AND (a.assessment_status='review_required' OR (a.assessment_status='reviewed'
      AND a.evidence_fingerprint IS NOT NULL
      AND a.evidence_fingerprint=p.direction_evidence_fingerprint))),
    'diseases', (
      -- The reviewed genetics scope (diseases.genetic_scope_*) is build provenance, not profile data.
      SELECT coalesce(jsonb_agg(to_jsonb(d) - 'missing_data_rules' - ARRAY['genetic_scope_ot_release',
        'genetic_scope_ot_api_version','genetic_scope_evidence_fetched_at','genetic_scope_method_id',
        'genetic_scope_root_disease_ids','genetic_scope_review_root_disease_ids','genetic_scope_terms',
        'genetic_scope_denied_terms','genetic_scope_eligible_gwas_studies','genetic_scope_blank_state',
        'genetic_scope_blank_explanation','genetic_scope_source','genetic_scope_eligibility_modules',
        'genetic_scope_members','genetic_scope_members_scored','genetic_scope_artifact_sha256']
        ORDER BY d.display_order NULLS LAST, d.code, d.id), '[]'::jsonb)
      FROM diseases d
    ),
    -- The retired September 10 import columns (literature methods text, full-text references and
    -- mechanism citation links) are never served (migration 20260927_r7c_legacy_profile_citation_columns).
    'profiles', (
      SELECT coalesce(jsonb_agg((to_jsonb(p) - 'metric_annotations' - 'literature_methods_text' - 'literature_full_text_references' - 'mechanism_key_citation_urls') || jsonb_build_object('gaps', target_atlas_core.active_profile_items(p.gaps, p.gaps_opportunities_review->'withheld'->'gaps'), 'opportunities', target_atlas_core.active_profile_items(p.opportunities, p.gaps_opportunities_review->'withheld'->'opportunities'), 'prose_claim_audit', target_atlas_core.active_prose_claim_audit(p.prose_claim_audit, p.gaps, p.opportunities, p.gaps_opportunities_review->'withheld')) ORDER BY d.display_order NULLS LAST, d.code, p.id), '[]'::jsonb)
      FROM target_disease_profiles p
      JOIN diseases d ON d.id = p.disease_id
      WHERE p.target_id = t.id
    ),
    'genetics', (
      SELECT coalesce(jsonb_agg(to_jsonb(g) - ARRAY['somatic_driver_evidence_id', 'somatic_driver_datasource_id', 'somatic_driver_ot_disease_id',
        'somatic_driver_ot_disease_name', 'somatic_driver_query_root_disease_id', 'somatic_driver_evidence_score',
        'somatic_driver_resource_score', 'somatic_driver_cohort_id', 'somatic_driver_cohort_short_name',
        'somatic_driver_cohort_description', 'somatic_driver_methods', 'somatic_driver_mutated_samples',
        'somatic_driver_literature', 'somatic_driver_eligible', 'somatic_driver_exclusion_rule',
        'somatic_driver_exclusion_reason', 'somatic_driver_rule_version', 'somatic_driver_ot_release',
        'somatic_driver_fetched_at', 'burden_interpretation', 'burden_interpretation_version', 'burden_evidence', 'burden_phenotype_id', 'burden_phenotype_label', 'burden_indication_label', 'burden_cohort_description', 'burden_explanation', 'burden_study_wide_significance', 'burden_therapeutic_direction', 'burden_source_url']
        -- The Genebass interpretation object from its typed columns (or the older jsonb column).
        || jsonb_build_object('burden_interpretation', coalesce(to_jsonb(g)->'burden_interpretation',
          CASE WHEN to_jsonb(g)->>'burden_interpretation_version' IS NOT NULL THEN jsonb_build_object(
            'version', to_jsonb(g)->'burden_interpretation_version', 'burden_evidence', to_jsonb(g)->'burden_evidence',
            'phenotype_id', to_jsonb(g)->'burden_phenotype_id', 'phenotype_label', to_jsonb(g)->'burden_phenotype_label',
            'indication_label', to_jsonb(g)->'burden_indication_label', 'cohort_description', to_jsonb(g)->'burden_cohort_description',
            'explanation', to_jsonb(g)->'burden_explanation', 'study_wide_significance', to_jsonb(g)->'burden_study_wide_significance',
            'therapeutic_direction', to_jsonb(g)->'burden_therapeutic_direction', 'source_url', to_jsonb(g)->'burden_source_url',
            'phenotype', to_jsonb(g)->'reported_context', 'variant_mask', to_jsonb(g)->'variant_annotation') END))
        ORDER BY g.display_order NULLS LAST, g.input_position NULLS LAST, g.result_kind, g.id), '[]'::jsonb)
      FROM genetic_results g
      WHERE g.target_id = t.id
        AND g.assessment_status IS DISTINCT FROM 'withdrawn'
        AND g.result_kind <> 'clingen' -- superseded target-wide context; use matched mendelian_support
        AND (g.result_kind <> 'clinvar' OR g.clinvar_current)
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(g.gwas_exclusion_details, '[]'::jsonb)) reason
                        WHERE reason->>'module' = 'disease_scope' OR
                          (reason->>'module' = 'gwas' AND reason->>'rule' = 'study_eligibility' AND
                           reason->>'reason' IN ('trait_not_indication', 'cross_trait_composite',
                             'mortality_or_multimorbidity_composite', 'broader_phenotype_minority', 'composite_with_risk_factor')))
        AND g.result_kind NOT IN ('gwas', 'somatic_driver') -- historical snapshot and redundant supplement: audit only
        AND (g.result_kind <> 'gwas_credible_set' OR g.gwas_current)
    ),
    'expression', (
      SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.result_kind, e.display_order NULLS LAST, e.reported_context NULLS LAST, e.study_id NULLS LAST, e.id), '[]'::jsonb)
      FROM expression_results e
      WHERE e.target_id = t.id
        AND (e.result_kind <> 'single_cell_differential_expression' OR e.analysis_status='tested')
        -- Any row the loader marked superseded or withheld stays for audit only.
        AND (e.analysis_status IS NULL OR e.analysis_status='tested')
    ),
    -- Database-owned executive-summary rules (FDR direction, reportable population).
    'expression_summary', (
      SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.target_disease_profile_id), '[]'::jsonb)
      FROM profile_expression_summary s
      WHERE s.target_id = t.id
    ),
    'publications', (
      SELECT coalesce(jsonb_agg(to_jsonb(e) || jsonb_build_object('publication',
        jsonb_build_object('id', p.id, 'title', p.title, 'year', p.year, 'first_publication_date', p.first_publication_date, 'online_publication_date', p.online_publication_date, 'print_publication_date', p.print_publication_date, 'publication_year_basis', p.publication_year_basis, 'publication_date_source_url', p.publication_date_source_url, 'pmid', p.pmid, 'doi', p.doi))
        ORDER BY e.disease_id NULLS LAST, e.target_disease_profile_id NULLS LAST, e.evidence_origin, e.display_order NULLS LAST, e.id), '[]'::jsonb)
      FROM publication_evidence e
      JOIN publications p ON p.id = e.publication_id
      WHERE e.target_id = t.id
        -- Retain superseded occurrences for audit without exposing them as active evidence.
        AND e.evidence_origin IS DISTINCT FROM 'superseded_profile_duplicate'
        AND coalesce(e.target_disease_assessment->>'status','') <> 'retracted'
    ),
    'assets', (
      SELECT coalesce(jsonb_agg((to_jsonb(e) - 'trial_source_observations') || jsonb_build_object('asset',
        jsonb_build_object('id', a.id, 'asset_name', a.asset_name, 'drug_id', a.drug_id, 'modality', a.modality, 'nct_ids', a.nct_ids))
        ORDER BY e.disease_id NULLS LAST, e.target_disease_profile_id NULLS LAST, e.evidence_origin, e.display_order NULLS LAST, e.id), '[]'::jsonb)
      FROM selected_assets e
      JOIN linked_assets a ON a.id = e.asset_id
    ),
    'clinical_candidates', (
      SELECT coalesce(jsonb_agg((to_jsonb(e) - 'trial_source_observations') || jsonb_build_object('asset',
        jsonb_build_object('id', a.id, 'asset_name', a.asset_name, 'drug_id', a.drug_id, 'modality', a.modality, 'nct_ids', a.nct_ids))
        ORDER BY e.disease_id NULLS LAST, e.evidence_origin, e.display_order NULLS LAST, e.id), '[]'::jsonb)
      FROM asset_evidence e
      LEFT JOIN therapeutic_assets a ON a.id = e.asset_id
      WHERE e.target_id = t.id
        AND e.evidence_origin IN ('published_clinical_candidate_target', 'published_clinical_candidate_indication')
    ),
    'annotations', (
      -- Pathways precede mechanism assignments; artwork is served in 'artwork', profile items never.
      SELECT coalesce(jsonb_agg(to_jsonb(a) - ARRAY['indication', 'src', 'image_sha256', 'evidence_fingerprint',
          'assessment_status', 'assessment_reason', 'provenance', 'target_disease_profile_id', 'item_kind', 'item_text',
          'text_md5', 'asserted_direction', 'dependencies', 'authored_dependency_fingerprint',
          'current_dependency_fingerprint', 'review_status', 'withheld_reason', 'rule_version', 'composition', 'requires_composition']
        ORDER BY a.annotation_kind = 'disease_mechanism_assignment', a.display_order NULLS LAST, a.source_position NULLS LAST, a.id), '[]'::jsonb)
      FROM target_annotations a
      WHERE a.target_id = t.id AND a.annotation_kind IN ('reactome_pathway', 'disease_mechanism_assignment')
    ),
    'trials', (
      SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.nct_id, c.id), '[]'::jsonb)
      FROM selected_trials c
    )
  )
  FROM selected t
), 'null'::jsonb)::text;
`;

/** bundle 的 SQL 占位替换：`:'slug'` → 带引号的基因符号（`'` → `''`）。 */
export function atlasProfileSql(symbol: string): string {
  return PROFILE_SQL_TEMPLATE.replaceAll(":'slug'", `'${symbol.replaceAll("'", "''")}'`);
}

/**
 * 该靶点的档案查询是否已有采集快照。`index` 缺失（老部署、索引 404）时返回 `false`，
 * 调用方必须区分「未知」与「未采集」：未知时不要标注、也不要拦截点击。
 */
export function isAtlasTargetCaptured(index: AppQueryIndex | undefined, symbol: string): boolean {
  return isTargetCaptured(index, atlasProfileSql(symbol));
}
