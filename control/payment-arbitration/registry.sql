-- Offline companion for the reviewed #411 schema. Never apply this file to a
-- running deployment: historical writers must first be drained and fenced.
-- The migrator must be a different principal from all runtime writers.
BEGIN;
CREATE SCHEMA payment_arb;
REVOKE ALL ON SCHEMA payment_arb FROM PUBLIC;
SET LOCAL search_path = payment_arb, pg_catalog;
CREATE TABLE payment_history_barrier (
  singleton smallint PRIMARY KEY CHECK (singleton=1),
  completed boolean NOT NULL DEFAULT false,
  inventory_digest text,
  reviewer text,
  CHECK (NOT completed OR (inventory_digest IS NOT NULL AND length(inventory_digest)>0 AND reviewer IS NOT NULL AND length(reviewer)>0))
);
INSERT INTO payment_history_barrier(singleton) VALUES (1);
CREATE TABLE payment_history_coverage (
  provider text NOT NULL CHECK (provider IN ('wechat','alipay','unionpay')),
  mode text NOT NULL CHECK (mode IN ('live','sandbox')),
  merchant_id text NOT NULL CHECK (merchant_id<>''),
  completed boolean NOT NULL DEFAULT false,
  inventory_digest text,
  reviewer text,
  PRIMARY KEY(provider,mode,merchant_id),
  CHECK (NOT completed OR (inventory_digest IS NOT NULL AND length(inventory_digest)>0 AND reviewer IS NOT NULL AND length(reviewer)>0))
);
CREATE TABLE payment_provider_registry (
  registry_id text PRIMARY KEY CHECK(registry_id<>''),
  provider text NOT NULL CHECK (provider IN ('wechat','alipay','unionpay')),
  mode text NOT NULL CHECK (mode IN ('live','sandbox')),
  merchant_id text NOT NULL CHECK (merchant_id<>''),
  provider_transaction_id text NOT NULL CHECK (provider_transaction_id<>''),
  source_instance text NOT NULL CHECK(source_instance<>''),
  source_table text NOT NULL CHECK(source_table<>''),
  source_record_id text NOT NULL CHECK(source_record_id<>''),
  recipient_subject text,
  amount_raw text,
  currency_raw text,
  writer_epoch text,
  original_ledger_id text,
  state text NOT NULL CHECK(state IN ('historical_credited','historical_reserved','v2_credited','blocked')),
  UNIQUE(provider,mode,merchant_id,provider_transaction_id),
  UNIQUE(source_instance,source_table,source_record_id)
);
CREATE TABLE payment_history_observation (
  observation_id text PRIMARY KEY CHECK(observation_id<>''),
  source_instance text NOT NULL CHECK(source_instance<>''),
  source_table text NOT NULL CHECK(source_table<>''),
  source_record_id text NOT NULL CHECK(source_record_id<>''),
  record_digest text NOT NULL CHECK(record_digest<>''),
  evidence_ref text NOT NULL CHECK(evidence_ref<>''),
  provider text, mode text, merchant_id text, provider_transaction_id text,
  recipient_subject text, amount_raw text, currency_raw text,
  observed_state text NOT NULL CHECK(observed_state IN ('historical_credited','historical_reserved')),
  UNIQUE(source_instance,source_table,source_record_id)
);
CREATE TABLE payment_registry_conflict (
  observation_id text NOT NULL REFERENCES payment_history_observation(observation_id),
  registry_id text NOT NULL REFERENCES payment_provider_registry(registry_id),
  reason text NOT NULL CHECK(reason<>''),
  PRIMARY KEY(observation_id,registry_id)
);
CREATE TABLE payment_history_source_conflict (
  conflict_id text PRIMARY KEY CHECK(conflict_id<>''),
  original_observation_id text NOT NULL REFERENCES payment_history_observation(observation_id),
  incoming_digest text NOT NULL, incoming_evidence_ref text NOT NULL, incoming_snapshot jsonb NOT NULL
);
CREATE TABLE payment_history_resolution (
  resolution_id text PRIMARY KEY CHECK(resolution_id<>''),
  kind text NOT NULL CHECK(kind IN ('observation','registry_conflict','source_conflict')),
  reference_id text NOT NULL CHECK(reference_id<>''), registry_id text NOT NULL DEFAULT '',
  disposition text NOT NULL CHECK(disposition IN ('confirmed_no_provider_credit','transaction_registered_and_blocked')),
  evidence_ref text NOT NULL CHECK(evidence_ref<>''), evidence_digest text NOT NULL CHECK(evidence_digest<>''),
  reviewer text NOT NULL CHECK(reviewer<>''), UNIQUE(kind,reference_id,registry_id)
);
CREATE FUNCTION payment_registry_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'payment_registry_immutable'; END IF;
 IF (NEW.registry_id,NEW.provider,NEW.mode,NEW.merchant_id,NEW.provider_transaction_id,
     NEW.source_instance,NEW.source_table,NEW.source_record_id,NEW.recipient_subject,
     NEW.amount_raw,NEW.currency_raw,NEW.writer_epoch,NEW.original_ledger_id)
    IS DISTINCT FROM
    (OLD.registry_id,OLD.provider,OLD.mode,OLD.merchant_id,OLD.provider_transaction_id,
     OLD.source_instance,OLD.source_table,OLD.source_record_id,OLD.recipient_subject,
     OLD.amount_raw,OLD.currency_raw,OLD.writer_epoch,OLD.original_ledger_id)
    OR NEW.state IS DISTINCT FROM OLD.state AND NEW.state<>'blocked'
 THEN RAISE EXCEPTION 'payment_registry_immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER payment_registry_immutable BEFORE UPDATE OR DELETE ON payment_provider_registry
FOR EACH ROW EXECUTE FUNCTION payment_registry_immutable();
CREATE FUNCTION payment_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'payment_history_immutable'; END $$;
CREATE TRIGGER payment_history_observation_immutable BEFORE UPDATE OR DELETE ON payment_history_observation
FOR EACH ROW EXECUTE FUNCTION payment_history_immutable();
CREATE TRIGGER payment_registry_conflict_immutable BEFORE UPDATE OR DELETE ON payment_registry_conflict
FOR EACH ROW EXECUTE FUNCTION payment_history_immutable();
CREATE TRIGGER payment_history_source_conflict_immutable BEFORE UPDATE OR DELETE ON payment_history_source_conflict
FOR EACH ROW EXECUTE FUNCTION payment_history_immutable();
CREATE TRIGGER payment_history_resolution_immutable BEFORE UPDATE OR DELETE ON payment_history_resolution
FOR EACH ROW EXECUTE FUNCTION payment_history_immutable();
CREATE FUNCTION payment_history_barrier_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,payment_arb,pg_temp AS $$
BEGIN
 IF NEW.completed AND NOT OLD.completed AND (
   EXISTS (SELECT 1 FROM payment_history_observation o WHERE (o.provider IS NULL OR o.provider NOT IN ('wechat','wecom','alipay','unionpay') OR o.mode IS NULL OR o.mode NOT IN ('live','sandbox') OR o.merchant_id IS NULL OR o.merchant_id='' OR o.provider_transaction_id IS NULL OR o.provider_transaction_id='' OR o.recipient_subject IS NULL OR o.recipient_subject='' OR o.amount_raw IS NULL OR o.amount_raw='' OR o.currency_raw IS NULL OR o.currency_raw='') AND NOT EXISTS (SELECT 1 FROM payment_history_resolution r WHERE r.kind='observation' AND r.reference_id=o.observation_id AND r.registry_id=''))
   OR EXISTS (SELECT 1 FROM payment_registry_conflict c WHERE NOT EXISTS (SELECT 1 FROM payment_history_resolution r WHERE r.kind='registry_conflict' AND r.reference_id=c.observation_id AND r.registry_id=c.registry_id))
   OR EXISTS (SELECT 1 FROM payment_history_source_conflict c WHERE NOT EXISTS (SELECT 1 FROM payment_history_resolution r WHERE r.kind='source_conflict' AND r.reference_id=c.conflict_id AND r.registry_id=''))
 ) THEN RAISE EXCEPTION 'payment_history_unresolved'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER payment_history_barrier_guard BEFORE UPDATE ON payment_history_barrier
FOR EACH ROW EXECUTE FUNCTION payment_history_barrier_guard();

-- Dedicated reviewer privilege, separate from import and runtime credentials.
-- A resolution never edits historical observations, clears a claim, credits a
-- wallet, or unblocks a registry entry. Evidence must be reviewed externally.
CREATE FUNCTION payment_resolve_history(p_resolution_id text,p_kind text,p_reference_id text,p_registry_id text,p_disposition text,p_evidence_ref text,p_evidence_digest text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,payment_arb,pg_temp AS $$
DECLARE frozen boolean; obs payment_history_observation%ROWTYPE; src payment_history_source_conflict%ROWTYPE; canonical_provider text; target_registered boolean:=false;
BEGIN
 SELECT completed INTO STRICT frozen FROM payment_history_barrier WHERE singleton=1 FOR SHARE;
 IF frozen THEN RAISE EXCEPTION 'payment_history_frozen'; END IF;
 IF p_resolution_id IS NULL OR p_resolution_id='' OR p_reference_id IS NULL OR p_reference_id='' OR p_evidence_ref IS NULL OR p_evidence_ref='' OR p_evidence_digest IS NULL OR p_evidence_digest='' OR p_registry_id IS NULL OR p_kind IS NULL OR p_disposition IS NULL OR p_kind NOT IN ('observation','registry_conflict','source_conflict') OR p_disposition NOT IN ('confirmed_no_provider_credit','transaction_registered_and_blocked') THEN RAISE EXCEPTION 'invalid_history_resolution'; END IF;
 IF p_kind='observation' THEN
   IF p_registry_id<>'' THEN RAISE EXCEPTION 'invalid_history_resolution'; END IF;
   SELECT * INTO obs FROM payment_history_observation WHERE observation_id=p_reference_id;
   IF NOT FOUND THEN RAISE EXCEPTION 'history_resolution_target_missing'; END IF;
   canonical_provider=CASE WHEN obs.provider='wecom' THEN 'wechat' ELSE obs.provider END;
   SELECT EXISTS(SELECT 1 FROM payment_provider_registry WHERE provider=canonical_provider AND mode=obs.mode AND merchant_id=obs.merchant_id AND provider_transaction_id=obs.provider_transaction_id AND state IN ('historical_credited','historical_reserved','blocked')) INTO target_registered;
 ELSIF p_kind='source_conflict' THEN
   IF p_registry_id<>'' THEN RAISE EXCEPTION 'invalid_history_resolution'; END IF;
   SELECT * INTO src FROM payment_history_source_conflict WHERE conflict_id=p_reference_id;
   IF NOT FOUND THEN RAISE EXCEPTION 'history_resolution_target_missing'; END IF;
   canonical_provider=CASE WHEN src.incoming_snapshot->>'provider'='wecom' THEN 'wechat' ELSE src.incoming_snapshot->>'provider' END;
   SELECT EXISTS(SELECT 1 FROM payment_provider_registry WHERE provider=canonical_provider AND mode=src.incoming_snapshot->>'mode' AND merchant_id=src.incoming_snapshot->>'merchant_id' AND provider_transaction_id=src.incoming_snapshot->>'transaction_id' AND state IN ('historical_credited','historical_reserved','blocked')) INTO target_registered;
 ELSE
   IF p_registry_id='' OR p_disposition<>'transaction_registered_and_blocked' OR NOT EXISTS(SELECT 1 FROM payment_registry_conflict c JOIN payment_provider_registry r ON r.registry_id=c.registry_id WHERE c.observation_id=p_reference_id AND c.registry_id=p_registry_id AND r.state='blocked') THEN RAISE EXCEPTION 'history_resolution_target_missing'; END IF;
   target_registered=true;
 END IF;
 IF p_disposition='transaction_registered_and_blocked' AND NOT target_registered THEN RAISE EXCEPTION 'history_resolution_unregistered'; END IF;
 INSERT INTO payment_history_resolution VALUES(p_resolution_id,p_kind,p_reference_id,p_registry_id,p_disposition,p_evidence_ref,p_evidence_digest,session_user::text);
END $$;

-- Import is deliberately a distinct DB privilege. Values are copied verbatim:
-- no inferred currency, no CNY conversion and no wallet/receipt writes.
CREATE FUNCTION payment_import_history(
 p_observation_id text,p_source_instance text,p_source_table text,p_source_record_id text,
 p_digest text,p_evidence_ref text,p_provider text,p_mode text,p_merchant_id text,p_transaction_id text,
 p_subject text,p_amount_raw text,p_currency_raw text,p_state text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,payment_arb,pg_temp AS $$
DECLARE old payment_history_observation%ROWTYPE; prior payment_provider_registry%ROWTYPE; inserted integer; frozen boolean; incoming jsonb; stored payment_history_source_conflict%ROWTYPE; canonical_provider text;
BEGIN
 SELECT completed INTO STRICT frozen FROM payment_history_barrier WHERE singleton=1 FOR SHARE;
 IF frozen THEN RAISE EXCEPTION 'payment_history_frozen'; END IF;
 IF p_observation_id IS NULL OR p_observation_id='' OR p_source_instance IS NULL OR p_source_instance='' OR p_source_table IS NULL OR p_source_table='' OR p_source_record_id IS NULL OR p_source_record_id='' OR p_digest IS NULL OR p_digest='' OR p_evidence_ref IS NULL OR p_evidence_ref='' OR p_state NOT IN ('historical_credited','historical_reserved') OR p_state IS NULL THEN
   RAISE EXCEPTION 'invalid_history_observation';
 END IF;
 INSERT INTO payment_history_observation VALUES(p_observation_id,p_source_instance,p_source_table,p_source_record_id,p_digest,p_evidence_ref,p_provider,p_mode,p_merchant_id,p_transaction_id,p_subject,p_amount_raw,p_currency_raw,p_state)
 ON CONFLICT (source_instance,source_table,source_record_id) DO NOTHING;
 GET DIAGNOSTICS inserted=ROW_COUNT;
 IF inserted=0 THEN
   SELECT * INTO old FROM payment_history_observation WHERE source_instance=p_source_instance AND source_table=p_source_table AND source_record_id=p_source_record_id;
   IF (old.record_digest,old.evidence_ref,old.provider,old.mode,old.merchant_id,old.provider_transaction_id,old.recipient_subject,old.amount_raw,old.currency_raw,old.observed_state)
      IS DISTINCT FROM (p_digest,p_evidence_ref,p_provider,p_mode,p_merchant_id,p_transaction_id,p_subject,p_amount_raw,p_currency_raw,p_state)
   THEN
     incoming=jsonb_build_object('provider',p_provider,'mode',p_mode,'merchant_id',p_merchant_id,'transaction_id',p_transaction_id,'subject',p_subject,'amount_raw',p_amount_raw,'currency_raw',p_currency_raw,'state',p_state);
     INSERT INTO payment_history_source_conflict VALUES(p_observation_id,old.observation_id,p_digest,p_evidence_ref,incoming) ON CONFLICT (conflict_id) DO NOTHING;
     GET DIAGNOSTICS inserted=ROW_COUNT;
     IF inserted=0 THEN
       SELECT * INTO STRICT stored FROM payment_history_source_conflict WHERE conflict_id=p_observation_id;
       IF (stored.original_observation_id,stored.incoming_digest,stored.incoming_evidence_ref,stored.incoming_snapshot) IS DISTINCT FROM (old.observation_id,p_digest,p_evidence_ref,incoming) THEN RAISE EXCEPTION 'history_conflict_id_collision'; END IF;
     END IF;
     UPDATE payment_provider_registry SET state='blocked' WHERE source_instance=p_source_instance AND source_table=p_source_table AND source_record_id=p_source_record_id AND state<>'blocked';
     RETURN 'source_conflict';
   END IF;
   RETURN 'duplicate';
 END IF;
 -- Missing or unknown identity remains an observation and blocks operator review;
 -- it is never guessed from current configuration or a phone number.
 canonical_provider=CASE WHEN p_provider='wecom' THEN 'wechat' ELSE p_provider END;
 IF canonical_provider IS NULL OR canonical_provider NOT IN ('wechat','alipay','unionpay') OR p_mode IS NULL OR p_mode NOT IN ('live','sandbox') OR p_merchant_id IS NULL OR p_merchant_id='' OR p_transaction_id IS NULL OR p_transaction_id='' THEN
   RETURN 'unresolved';
 END IF;
 INSERT INTO payment_provider_registry(registry_id,provider,mode,merchant_id,provider_transaction_id,source_instance,source_table,source_record_id,recipient_subject,amount_raw,currency_raw,state)
 VALUES('history:'||p_observation_id,canonical_provider,p_mode,p_merchant_id,p_transaction_id,p_source_instance,p_source_table,p_source_record_id,p_subject,p_amount_raw,p_currency_raw,p_state)
 ON CONFLICT (provider,mode,merchant_id,provider_transaction_id) DO NOTHING;
 GET DIAGNOSTICS inserted=ROW_COUNT;
 IF inserted=1 THEN RETURN 'registered'; END IF;
 SELECT * INTO STRICT prior FROM payment_provider_registry WHERE provider=canonical_provider AND mode=p_mode AND merchant_id=p_merchant_id AND provider_transaction_id=p_transaction_id FOR UPDATE;
 INSERT INTO payment_registry_conflict VALUES(p_observation_id,prior.registry_id,'multiple_sources_for_provider_transaction');
 UPDATE payment_provider_registry SET state='blocked' WHERE registry_id=prior.registry_id AND state<>'blocked';
 RETURN 'conflict';
END $$;

-- Register an already committed v2 receipt without creating a new receipt or
-- credit. Requires a matching original recharge ledger and retained evidence.
CREATE FUNCTION payment_import_existing_v2(p_key text,p_observation_id text,p_digest text,p_evidence_ref text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,payment_arb,pg_temp AS $$
DECLARE r public.payment_receipts_v2%ROWTYPE; old payment_history_observation%ROWTYPE; prior payment_provider_registry%ROWTYPE; stored payment_history_source_conflict%ROWTYPE; incoming jsonb; frozen boolean; inserted integer; matches integer:=0; exact_match boolean:=false;
BEGIN
 SELECT completed INTO STRICT frozen FROM payment_history_barrier WHERE singleton=1 FOR SHARE;
 IF frozen THEN RAISE EXCEPTION 'payment_history_frozen'; END IF;
 IF p_key IS NULL OR p_key='' OR p_observation_id IS NULL OR p_observation_id='' OR p_digest IS NULL OR p_digest='' OR p_evidence_ref IS NULL OR p_evidence_ref='' THEN RAISE EXCEPTION 'invalid_v2_history_evidence'; END IF;
 SELECT receipt.* INTO r FROM public.payment_receipts_v2 receipt JOIN public.wallet_ledger ledger ON ledger.id=receipt.ledger_id AND ledger.user_id=receipt.user_id AND ledger.amount=receipt.amount_fen AND ledger.kind='recharge' WHERE receipt.payment_key=p_key FOR SHARE OF receipt,ledger;
 IF NOT FOUND THEN RAISE EXCEPTION 'v2_history_ledger_missing'; END IF;
 INSERT INTO payment_history_observation VALUES(p_observation_id,r.ledger_instance_id,'payment_receipts_v2',r.payment_key,p_digest,p_evidence_ref,r.provider,r.mode,r.merchant_id,r.provider_transaction_id,r.recipient_subject,r.amount_fen::text,r.currency,'historical_credited') ON CONFLICT (source_instance,source_table,source_record_id) DO NOTHING;
 GET DIAGNOSTICS inserted=ROW_COUNT;
 IF inserted=0 THEN
   SELECT * INTO STRICT old FROM payment_history_observation WHERE source_instance=r.ledger_instance_id AND source_table='payment_receipts_v2' AND source_record_id=r.payment_key;
   IF (old.record_digest,old.evidence_ref,old.provider,old.mode,old.merchant_id,old.provider_transaction_id,old.recipient_subject,old.amount_raw,old.currency_raw,old.observed_state)
      IS DISTINCT FROM (p_digest,p_evidence_ref,r.provider,r.mode,r.merchant_id,r.provider_transaction_id,r.recipient_subject,r.amount_fen::text,r.currency,'historical_credited') THEN
     incoming=jsonb_build_object('payment_key',p_key,'ledger_id',r.ledger_id,'provider',r.provider,'mode',r.mode,'merchant_id',r.merchant_id,'transaction_id',r.provider_transaction_id,'subject',r.recipient_subject,'amount_raw',r.amount_fen::text,'currency_raw',r.currency);
     INSERT INTO payment_history_source_conflict VALUES(p_observation_id,old.observation_id,p_digest,p_evidence_ref,incoming) ON CONFLICT (conflict_id) DO NOTHING;
     GET DIAGNOSTICS inserted=ROW_COUNT;
     IF inserted=0 THEN
       SELECT * INTO STRICT stored FROM payment_history_source_conflict WHERE conflict_id=p_observation_id;
       IF (stored.original_observation_id,stored.incoming_digest,stored.incoming_evidence_ref,stored.incoming_snapshot) IS DISTINCT FROM (old.observation_id,p_digest,p_evidence_ref,incoming) THEN RAISE EXCEPTION 'history_conflict_id_collision'; END IF;
     END IF;
     UPDATE payment_provider_registry SET state='blocked' WHERE source_instance=r.ledger_instance_id AND source_table='payment_receipts_v2' AND source_record_id=r.payment_key AND state<>'blocked';
     RETURN 'source_conflict';
   END IF;
 END IF;
 INSERT INTO payment_provider_registry(registry_id,provider,mode,merchant_id,provider_transaction_id,source_instance,source_table,source_record_id,recipient_subject,amount_raw,currency_raw,writer_epoch,original_ledger_id,state)
 VALUES(r.payment_key,r.provider,r.mode,r.merchant_id,r.provider_transaction_id,r.ledger_instance_id,'payment_receipts_v2',r.payment_key,r.recipient_subject,r.amount_fen::text,r.currency,r.writer_epoch,r.ledger_id,'v2_credited') ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS inserted=ROW_COUNT;
 IF inserted=1 THEN RETURN 'registered'; END IF;
 FOR prior IN SELECT * FROM payment_provider_registry WHERE registry_id=r.payment_key OR (provider=r.provider AND mode=r.mode AND merchant_id=r.merchant_id AND provider_transaction_id=r.provider_transaction_id) OR (source_instance=r.ledger_instance_id AND source_table='payment_receipts_v2' AND source_record_id=r.payment_key) FOR UPDATE LOOP
   matches=matches+1;
   IF (prior.registry_id,prior.provider,prior.mode,prior.merchant_id,prior.provider_transaction_id,prior.source_instance,prior.source_table,prior.source_record_id,prior.recipient_subject,prior.amount_raw,prior.currency_raw,prior.writer_epoch,prior.original_ledger_id,prior.state)
      IS NOT DISTINCT FROM (r.payment_key,r.provider,r.mode,r.merchant_id,r.provider_transaction_id,r.ledger_instance_id,'payment_receipts_v2',r.payment_key,r.recipient_subject,r.amount_fen::text,r.currency,r.writer_epoch,r.ledger_id,'v2_credited') THEN exact_match=true;
   ELSE
     INSERT INTO payment_registry_conflict VALUES(COALESCE(old.observation_id,p_observation_id),prior.registry_id,'existing_v2_registry_conflict') ON CONFLICT DO NOTHING;
     UPDATE payment_provider_registry SET state='blocked' WHERE registry_id=prior.registry_id AND state<>'blocked';
   END IF;
 END LOOP;
 IF matches=1 AND exact_match THEN RETURN 'duplicate'; END IF;
 IF matches=0 THEN RAISE EXCEPTION 'v2_history_registry_missing'; END IF;
 RETURN 'conflict';
END $$;

-- Executed inside the same transaction as #411 receipt, wallet and ledger.
-- The scope is closed until the independently reviewed inventory is complete.
CREATE FUNCTION payment_global_receipt_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,payment_arb,pg_temp AS $$
DECLARE existing payment_provider_registry%ROWTYPE; inserted integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM payment_history_barrier WHERE singleton=1 AND completed FOR SHARE) OR
    NOT EXISTS(SELECT 1 FROM payment_history_coverage WHERE provider=NEW.provider AND mode=NEW.mode AND merchant_id=NEW.merchant_id AND completed FOR SHARE)
 THEN RAISE EXCEPTION USING ERRCODE='P2002', MESSAGE='payment_history_coverage_incomplete'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.payment_authority WHERE singleton=1 AND instance_id=NEW.ledger_instance_id AND active_writer_epoch=NEW.writer_epoch AND credits_enabled FOR SHARE)
 THEN RAISE EXCEPTION USING ERRCODE='P2002', MESSAGE='payment_writer_epoch_invalid'; END IF;
 -- An already existing receipt with no registry must be imported/reconciled;
 -- do not silently treat absence from the new registry as proof of non-credit.
 IF EXISTS(SELECT 1 FROM public.payment_receipts_v2 WHERE payment_key=NEW.payment_key)
    AND NOT EXISTS(SELECT 1 FROM payment_provider_registry WHERE registry_id=NEW.payment_key)
 THEN RAISE EXCEPTION USING ERRCODE='P2001', MESSAGE='payment_legacy_receipt_unregistered'; END IF;
 INSERT INTO payment_provider_registry(registry_id,provider,mode,merchant_id,provider_transaction_id,source_instance,source_table,source_record_id,recipient_subject,amount_raw,currency_raw,writer_epoch,original_ledger_id,state)
 VALUES(NEW.payment_key,NEW.provider,NEW.mode,NEW.merchant_id,NEW.provider_transaction_id,NEW.ledger_instance_id,'payment_receipts_v2',NEW.payment_key,NEW.recipient_subject,NEW.amount_fen::text,NEW.currency,NEW.writer_epoch,NEW.ledger_id,'v2_credited')
 ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS inserted=ROW_COUNT;
 IF inserted=1 THEN RETURN NEW; END IF;
 SELECT * INTO existing FROM payment_provider_registry WHERE registry_id=NEW.payment_key FOR SHARE;
 IF NOT FOUND OR existing.state<>'v2_credited' OR
    (existing.provider,existing.mode,existing.merchant_id,existing.provider_transaction_id,existing.source_instance,existing.source_table,existing.source_record_id,existing.recipient_subject,existing.amount_raw,existing.currency_raw)
    IS DISTINCT FROM
    (NEW.provider,NEW.mode,NEW.merchant_id,NEW.provider_transaction_id,NEW.ledger_instance_id,'payment_receipts_v2',NEW.payment_key,NEW.recipient_subject,NEW.amount_fen::text,NEW.currency)
 THEN RAISE EXCEPTION USING ERRCODE='P2001', MESSAGE='payment_global_claim_conflict'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.payment_receipts_v2 WHERE payment_key=existing.registry_id AND ledger_id=existing.original_ledger_id) THEN RAISE EXCEPTION USING ERRCODE='P2001', MESSAGE='payment_registry_receipt_missing'; END IF;
 RETURN NEW;
END $$;
-- #411's lookup must invoke this inside its existing authority-locked
-- transaction before returning any found receipt. A missing receipt is never
-- evidence that a historical transaction was not credited.
CREATE FUNCTION payment_assert_registered_receipt(p_key text,p_instance text,p_subject text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,payment_arb,pg_temp AS $$
DECLARE r public.payment_receipts_v2%ROWTYPE; registered payment_provider_registry%ROWTYPE;
BEGIN
 SELECT * INTO r FROM public.payment_receipts_v2 WHERE payment_key=p_key FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P2001', MESSAGE='payment_lookup_receipt_missing'; END IF;
 IF r.ledger_instance_id IS DISTINCT FROM p_instance OR r.recipient_subject IS DISTINCT FROM p_subject THEN RAISE EXCEPTION USING ERRCODE='P2001', MESSAGE='payment_lookup_binding_conflict'; END IF;
 IF NOT EXISTS(SELECT 1 FROM payment_history_barrier WHERE singleton=1 AND completed FOR SHARE) OR NOT EXISTS(SELECT 1 FROM payment_history_coverage WHERE provider=r.provider AND mode=r.mode AND merchant_id=r.merchant_id AND completed FOR SHARE) THEN RAISE EXCEPTION USING ERRCODE='P2002', MESSAGE='payment_history_coverage_incomplete'; END IF;
 SELECT * INTO registered FROM payment_provider_registry WHERE registry_id=p_key FOR SHARE;
 IF NOT FOUND OR registered.state<>'v2_credited' OR
    (registered.provider,registered.mode,registered.merchant_id,registered.provider_transaction_id,registered.source_instance,registered.source_table,registered.source_record_id,registered.recipient_subject,registered.amount_raw,registered.currency_raw,registered.writer_epoch,registered.original_ledger_id)
    IS DISTINCT FROM
    (r.provider,r.mode,r.merchant_id,r.provider_transaction_id,r.ledger_instance_id,'payment_receipts_v2',r.payment_key,r.recipient_subject,r.amount_fen::text,r.currency,r.writer_epoch,r.ledger_id)
 THEN RAISE EXCEPTION USING ERRCODE='P2001', MESSAGE='payment_lookup_registry_conflict'; END IF;
END $$;
CREATE TRIGGER payment_global_receipt_guard BEFORE INSERT ON public.payment_receipts_v2
FOR EACH ROW EXECUTE FUNCTION payment_global_receipt_guard();
REVOKE ALL ON ALL TABLES IN SCHEMA payment_arb FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA payment_arb FROM PUBLIC;
COMMIT;
