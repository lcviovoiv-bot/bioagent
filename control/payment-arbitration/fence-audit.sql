-- Read-only evidence for ONE explicitly identified old principal. This does
-- not revoke credentials, enumerate unknown principals or fence SQLite mounts.
\set ON_ERROR_STOP on
\if :{?old_role}
\else
  \echo 'old_role is required'
  SELECT 1/0;
\endif
\if :{?runtime_role}
\else
  \echo 'runtime_role is required'
  SELECT 1/0;
\endif
SET default_transaction_read_only=on;
SELECT (
  (SELECT rolsuper OR pg_has_role(current_user,'pg_read_all_stats','MEMBER') FROM pg_roles WHERE rolname=current_user)
  AND NOT old.rolcanlogin AND NOT old.rolsuper AND NOT old.rolcreaterole
  AND NOT EXISTS(SELECT 1 FROM pg_roles member WHERE member.rolcanlogin AND NOT member.rolsuper AND pg_has_role(member.oid,old.oid,'MEMBER'))
  AND NOT EXISTS(SELECT 1 FROM pg_database d WHERE d.datname=current_database() AND pg_has_role(old.oid,d.datdba,'MEMBER'))
  AND NOT EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN ('public','payment_arb') AND pg_has_role(old.oid,n.nspowner,'MEMBER'))
  AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ((n.nspname,c.relname) IN (('public','user_wallets'),('public','wallet_ledger'),('public','payment_receipts_v2'),('public','payment_authority')) OR n.nspname='payment_arb') AND c.relkind IN ('r','p','v','m','f') AND (has_table_privilege(old.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') OR has_any_column_privilege(old.oid,c.oid,'INSERT,UPDATE,REFERENCES')))
  AND NOT has_table_privilege(old.oid,'public.user_wallets','UPDATE')
  AND NOT has_any_column_privilege(old.oid,'public.user_wallets','UPDATE')
  AND NOT has_table_privilege(old.oid,'public.wallet_ledger','INSERT')
  AND NOT has_any_column_privilege(old.oid,'public.wallet_ledger','INSERT')
  AND NOT has_table_privilege(old.oid,'public.payment_receipts_v2','INSERT')
  AND NOT has_any_column_privilege(old.oid,'public.payment_receipts_v2','INSERT')
  AND NOT has_schema_privilege(old.oid,'payment_arb','CREATE')
  AND NOT EXISTS(SELECT 1 FROM pg_stat_activity WHERE usename=old.rolname)
  AND NOT EXISTS(SELECT 1 FROM pg_prepared_xacts WHERE owner=old.rolname)
  AND NOT runtime.rolsuper AND NOT runtime.rolcreaterole
  AND EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.payment_authority'::regclass AND c.contype='c' AND c.convalidated AND pg_get_constraintdef(c.oid)='CHECK ((singleton = 1))')
  AND NOT has_schema_privilege(runtime.oid,'public','CREATE')
  AND NOT has_schema_privilege(runtime.oid,'payment_arb','CREATE')
  AND NOT EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN ('public','payment_arb') AND pg_has_role(runtime.oid,n.nspowner,'MEMBER'))
  AND NOT EXISTS(SELECT 1 FROM pg_database d WHERE d.datname=current_database() AND pg_has_role(runtime.oid,d.datdba,'MEMBER'))
  AND NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='payment_arb' AND pg_has_role(runtime.oid,p.proowner,'MEMBER'))
  AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ((n.nspname,c.relname) IN (('public','user_wallets'),('public','wallet_ledger'),('public','payment_receipts_v2'),('public','payment_authority')) OR n.nspname='payment_arb') AND pg_has_role(runtime.oid,c.relowner,'MEMBER'))
  AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='payment_arb' AND c.relkind IN ('r','p','v','m','f') AND (has_table_privilege(runtime.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') OR has_any_column_privilege(runtime.oid,c.oid,'INSERT,UPDATE,REFERENCES')))
  AND NOT has_function_privilege(runtime.oid,'payment_arb.payment_import_history(text,text,text,text,text,text,text,text,text,text,text,text,text,text)','EXECUTE')
  AND NOT has_function_privilege(runtime.oid,'payment_arb.payment_import_existing_v2(text,text,text,text)','EXECUTE')
  AND NOT has_function_privilege(runtime.oid,'payment_arb.payment_resolve_history(text,text,text,text,text,text,text)','EXECUTE')
  -- A NOINHERIT membership can still permit SET ROLE. Check every role the
  -- runtime may become, not merely privileges inherited in its current role.
  AND NOT EXISTS (
    SELECT 1 FROM pg_roles candidate
    WHERE (candidate.oid=runtime.oid OR pg_has_role(runtime.oid,candidate.oid,'SET')) AND (
      candidate.rolsuper OR candidate.rolcreaterole OR candidate.rolbypassrls OR candidate.rolreplication
      OR EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=candidate.oid AND m.admin_option)
      OR pg_has_role(candidate.oid,'pg_execute_server_program','MEMBER') OR pg_has_role(candidate.oid,'pg_write_server_files','MEMBER') OR pg_has_role(candidate.oid,'pg_read_server_files','MEMBER')
      OR has_parameter_privilege(candidate.oid,'session_replication_role','SET,ALTER SYSTEM')
      OR has_schema_privilege(candidate.oid,'public','CREATE') OR has_schema_privilege(candidate.oid,'payment_arb','CREATE')
      OR EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN ('public','payment_arb') AND pg_has_role(candidate.oid,n.nspowner,'MEMBER'))
      OR EXISTS(SELECT 1 FROM pg_database d WHERE d.datname=current_database() AND pg_has_role(candidate.oid,d.datdba,'MEMBER'))
      OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='payment_arb' AND pg_has_role(candidate.oid,p.proowner,'MEMBER'))
      OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE ((n.nspname,c.relname) IN (('public','user_wallets'),('public','wallet_ledger'),('public','payment_receipts_v2'),('public','payment_authority')) OR n.nspname='payment_arb') AND pg_has_role(candidate.oid,c.relowner,'MEMBER'))
      OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE (n.nspname,c.relname) IN (('public','user_wallets'),('public','wallet_ledger'),('public','payment_receipts_v2')) AND (has_table_privilege(candidate.oid,c.oid,'TRIGGER,REFERENCES') OR has_any_column_privilege(candidate.oid,c.oid,'REFERENCES')))
      OR has_table_privilege(candidate.oid,'public.payment_authority','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
      OR has_any_column_privilege(candidate.oid,'public.payment_authority','INSERT,REFERENCES')
      OR EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid='public.payment_authority'::regclass AND a.attnum>0 AND NOT a.attisdropped AND a.attname<>'singleton' AND has_column_privilege(candidate.oid,a.attrelid,a.attnum,'UPDATE'))
      OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='payment_arb' AND c.relkind IN ('r','p','v','m','f') AND (has_table_privilege(candidate.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') OR has_any_column_privilege(candidate.oid,c.oid,'INSERT,UPDATE,REFERENCES')))
      OR has_function_privilege(candidate.oid,'payment_arb.payment_import_history(text,text,text,text,text,text,text,text,text,text,text,text,text,text)','EXECUTE')
      OR has_function_privilege(candidate.oid,'payment_arb.payment_import_existing_v2(text,text,text,text)','EXECUTE')
      OR has_function_privilege(candidate.oid,'payment_arb.payment_resolve_history(text,text,text,text,text,text,text)','EXECUTE')
    )
  )
  AND has_schema_privilege(runtime.oid,'payment_arb','USAGE')
  AND has_function_privilege(runtime.oid,'payment_arb.payment_assert_registered_receipt(text,text,text)','EXECUTE')
) AS fence_checks_pass
FROM pg_roles old CROSS JOIN pg_roles runtime WHERE old.rolname=:'old_role' AND runtime.rolname=:'runtime_role' \gset
\if :fence_checks_pass
  \echo 'named_postgres_role_checks_pass; external_fencing_not_proven'
\else
  \echo 'named_postgres_role_checks_failed'
  SELECT 1/0;
\endif
