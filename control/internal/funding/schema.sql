-- Explicit operator installation only. Never called by db.Migrate/serve.
CREATE SCHEMA bioagent_funding;
REVOKE ALL ON SCHEMA bioagent_funding FROM PUBLIC;
CREATE TABLE bioagent_funding.scopes (
 user_id text PRIMARY KEY REFERENCES public.users(id),
 state text NOT NULL CHECK(state IN ('accepting','fenced')),
 generation bigint NOT NULL DEFAULT 1 CHECK(generation=1),
 fence_id text, fenced_at timestamptz,
 CHECK((state='accepting' AND fence_id IS NULL AND fenced_at IS NULL) OR
       (state='fenced' AND fence_id ~ '^[0-9a-f]{64}$' AND fenced_at IS NOT NULL))
);
CREATE TABLE bioagent_funding.operations (
 operation_id text PRIMARY KEY, user_id text NOT NULL REFERENCES public.users(id),
 job_id text NOT NULL, kind text NOT NULL CHECK(kind IN ('submit','cancel','poll')),
 request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
 state text NOT NULL CHECK(state IN ('sending','unknown','observed')),
 result_json text, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 observed_at timestamptz
);
CREATE TABLE bioagent_funding.snapshots (
 snapshot_id text PRIMARY KEY, user_id text NOT NULL REFERENCES public.users(id),
 fence_id text NOT NULL, metadata_json text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE bioagent_funding.snapshot_items (
 snapshot_id text NOT NULL REFERENCES bioagent_funding.snapshots(snapshot_id),
 section text NOT NULL, ordinal bigint NOT NULL CHECK(ordinal>0), payload text NOT NULL,
 PRIMARY KEY(snapshot_id,section,ordinal)
);

CREATE TABLE bioagent_funding.never_sent_jobs (
 job_id text PRIMARY KEY REFERENCES public.jobs(id) CHECK(job_id ~ '^fi_never_[0-9a-f]{32}$'), user_id text NOT NULL REFERENCES public.users(id),
 protocol integer NOT NULL CHECK(protocol=1), scope_generation bigint NOT NULL CHECK(scope_generation=1),
 reason text NOT NULL CHECK(reason='insufficient_balance'), request_json jsonb NOT NULL, job_json jsonb NOT NULL,
 required_fen bigint NOT NULL CHECK(required_fen>0), available_fen bigint NOT NULL CHECK(available_fen>=0 AND available_fen<required_fen),
 frozen_fen bigint NOT NULL CHECK(frozen_fen>=0), created_at timestamptz NOT NULL
);

CREATE FUNCTION bioagent_funding.scope_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'funding_scope_immutable'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.state<>'accepting' OR NEW.fence_id IS NOT NULL THEN RAISE EXCEPTION 'funding_scope_invalid'; END IF;
 ELSE
  IF OLD.user_id IS DISTINCT FROM NEW.user_id OR OLD.generation IS DISTINCT FROM NEW.generation
   OR OLD.state<>'accepting' OR NEW.state<>'fenced' THEN RAISE EXCEPTION 'funding_scope_immutable'; END IF;
 END IF;
 RETURN NEW;
END
$body$;
CREATE TRIGGER scope_guard BEFORE INSERT OR UPDATE OR DELETE ON bioagent_funding.scopes FOR EACH ROW EXECUTE FUNCTION bioagent_funding.scope_guard();
ALTER TABLE bioagent_funding.scopes ENABLE ALWAYS TRIGGER scope_guard;

CREATE FUNCTION bioagent_funding.ensure_scope(uid text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
DECLARE current_state text;
BEGIN
 SELECT state INTO current_state FROM bioagent_funding.scopes WHERE user_id=uid FOR UPDATE;
 IF NOT FOUND THEN
  PERFORM id FROM public.users WHERE id=uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'funding_user_missing'; END IF;
  INSERT INTO bioagent_funding.scopes(user_id,state) VALUES(uid,'accepting') ON CONFLICT(user_id) DO NOTHING;
  SELECT state INTO current_state FROM bioagent_funding.scopes WHERE user_id=uid FOR UPDATE;
 END IF;
 IF current_state NOT IN ('accepting','fenced') OR current_state IS NULL THEN RAISE EXCEPTION 'funding_scope_unknown'; END IF;
 RETURN current_state;
END
$body$;

-- Lock order: caller's scope, then job advisory key. Never lock another owner scope.
CREATE FUNCTION bioagent_funding.validate_job_reference(uid text,jid text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
BEGIN
 IF jid IS NULL OR jid='' THEN RETURN; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(jid,378));
 IF pg_catalog.left(jid,9)='fi_never_' OR EXISTS(SELECT 1 FROM public.jobs WHERE id=jid AND user_id<>uid)
 OR EXISTS(SELECT 1 FROM bioagent_funding.never_sent_jobs WHERE job_id=jid) THEN
  RAISE EXCEPTION 'funding_job_reference_denied';
 END IF;
END
$body$;

CREATE FUNCTION bioagent_funding.money_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
DECLARE uid text; current_state text; jid text; ref text; bill_owner text;
BEGIN
 IF TG_OP='UPDATE' AND OLD.user_id IS DISTINCT FROM NEW.user_id THEN RAISE EXCEPTION 'funding_owner_immutable'; END IF;
 IF TG_OP='DELETE' THEN uid:=OLD.user_id; ELSE uid:=NEW.user_id; END IF;
 SELECT state INTO current_state FROM bioagent_funding.scopes WHERE user_id=uid FOR UPDATE;
 IF NOT FOUND OR current_state IS DISTINCT FROM 'accepting' THEN RAISE EXCEPTION 'funding_scope_denied'; END IF;
 IF TG_TABLE_NAME='jobs' THEN
  IF TG_OP='DELETE' THEN jid:=OLD.id; ELSE jid:=NEW.id; END IF;
  IF TG_OP='UPDATE' AND OLD.id IS DISTINCT FROM NEW.id THEN RAISE EXCEPTION 'funding_identity_immutable'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(jid,378));
  IF (TG_OP<>'INSERT' AND pg_catalog.left(jid,9)='fi_never_') OR EXISTS(SELECT 1 FROM bioagent_funding.never_sent_jobs WHERE job_id=jid) THEN RAISE EXCEPTION 'funding_never_sent_job_immutable'; END IF;
  IF EXISTS(SELECT 1 FROM public.task_bills WHERE job_id=jid AND user_id<>uid)
   OR EXISTS(SELECT 1 FROM bioagent_funding.operations WHERE job_id=jid AND user_id<>uid) THEN RAISE EXCEPTION 'funding_job_owner_conflict'; END IF;
 ELSIF TG_TABLE_NAME='task_bills' THEN
  IF TG_OP='UPDATE' AND (OLD.id IS DISTINCT FROM NEW.id OR OLD.job_id IS DISTINCT FROM NEW.job_id) THEN RAISE EXCEPTION 'funding_identity_immutable'; END IF;
  IF TG_OP='DELETE' THEN jid:=OLD.job_id; ELSE jid:=NEW.job_id; END IF;
  PERFORM bioagent_funding.validate_job_reference(uid,jid);
 ELSIF TG_TABLE_NAME='wallet_ledger' THEN
  IF TG_OP='UPDATE' AND (OLD.id IS DISTINCT FROM NEW.id OR OLD.ref_id IS DISTINCT FROM NEW.ref_id) THEN RAISE EXCEPTION 'funding_identity_immutable'; END IF;
  IF TG_OP='DELETE' THEN ref:=OLD.ref_id; ELSE ref:=NEW.ref_id; END IF;
  SELECT job_id,user_id INTO jid,bill_owner FROM public.task_bills WHERE id=ref;
  IF FOUND THEN
   IF bill_owner<>uid THEN RAISE EXCEPTION 'funding_ledger_owner_conflict'; END IF;
   PERFORM bioagent_funding.validate_job_reference(uid,jid);
  ELSE
   PERFORM bioagent_funding.validate_job_reference(uid,ref);
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END
$body$;
CREATE TRIGGER funding_money_guard BEFORE INSERT OR UPDATE OR DELETE ON public.user_wallets FOR EACH ROW EXECUTE FUNCTION bioagent_funding.money_guard();
CREATE TRIGGER funding_money_guard BEFORE INSERT OR UPDATE OR DELETE ON public.task_bills FOR EACH ROW EXECUTE FUNCTION bioagent_funding.money_guard();
CREATE TRIGGER funding_money_guard BEFORE INSERT OR UPDATE OR DELETE ON public.wallet_ledger FOR EACH ROW EXECUTE FUNCTION bioagent_funding.money_guard();
CREATE TRIGGER funding_money_guard BEFORE INSERT OR UPDATE OR DELETE ON public.jobs FOR EACH ROW EXECUTE FUNCTION bioagent_funding.money_guard();
CREATE TRIGGER funding_money_guard BEFORE INSERT OR UPDATE OR DELETE ON public.plan_confirms FOR EACH ROW EXECUTE FUNCTION bioagent_funding.money_guard();
ALTER TABLE public.user_wallets ENABLE ALWAYS TRIGGER funding_money_guard;
ALTER TABLE public.task_bills ENABLE ALWAYS TRIGGER funding_money_guard;
ALTER TABLE public.wallet_ledger ENABLE ALWAYS TRIGGER funding_money_guard;
ALTER TABLE public.jobs ENABLE ALWAYS TRIGGER funding_money_guard;
ALTER TABLE public.plan_confirms ENABLE ALWAYS TRIGGER funding_money_guard;

CREATE FUNCTION bioagent_funding.immutable_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
BEGIN RAISE EXCEPTION 'funding_snapshot_immutable'; END
$body$;
CREATE TRIGGER snapshot_immutable BEFORE UPDATE OR DELETE ON bioagent_funding.snapshots FOR EACH ROW EXECUTE FUNCTION bioagent_funding.immutable_guard();
CREATE TRIGGER snapshot_item_immutable BEFORE UPDATE OR DELETE ON bioagent_funding.snapshot_items FOR EACH ROW EXECUTE FUNCTION bioagent_funding.immutable_guard();
ALTER TABLE bioagent_funding.snapshots ENABLE ALWAYS TRIGGER snapshot_immutable;
ALTER TABLE bioagent_funding.snapshot_items ENABLE ALWAYS TRIGGER snapshot_item_immutable;
CREATE FUNCTION bioagent_funding.operation_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
DECLARE current_state text;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'funding_operation_immutable'; END IF;
 SELECT state INTO current_state FROM bioagent_funding.scopes WHERE user_id=NEW.user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'funding_scope_unknown'; END IF;
 PERFORM bioagent_funding.validate_job_reference(NEW.user_id,NEW.job_id);
 IF TG_OP='INSERT' THEN
  IF current_state<>'accepting' OR NEW.state<>'sending' OR NEW.result_json IS NOT NULL THEN RAISE EXCEPTION 'funding_operation_denied'; END IF;
 ELSE
  IF OLD.operation_id IS DISTINCT FROM NEW.operation_id OR OLD.user_id IS DISTINCT FROM NEW.user_id
   OR OLD.job_id IS DISTINCT FROM NEW.job_id OR OLD.kind IS DISTINCT FROM NEW.kind
   OR OLD.request_digest IS DISTINCT FROM NEW.request_digest OR OLD.created_at IS DISTINCT FROM NEW.created_at
   OR OLD.state<>'sending' OR NEW.state NOT IN ('unknown','observed') THEN RAISE EXCEPTION 'funding_operation_immutable'; END IF;
 END IF;
 RETURN NEW;
END
$body$;
CREATE TRIGGER operation_guard BEFORE INSERT OR UPDATE OR DELETE ON bioagent_funding.operations FOR EACH ROW EXECUTE FUNCTION bioagent_funding.operation_guard();
ALTER TABLE bioagent_funding.operations ENABLE ALWAYS TRIGGER operation_guard;
CREATE TRIGGER never_sent_immutable BEFORE UPDATE OR DELETE ON bioagent_funding.never_sent_jobs FOR EACH ROW EXECUTE FUNCTION bioagent_funding.immutable_guard();
ALTER TABLE bioagent_funding.never_sent_jobs ENABLE ALWAYS TRIGGER never_sent_immutable;

CREATE FUNCTION bioagent_funding.create_insufficient_job(uid text,pipeline text,cpu integer,memory_mb integer,seconds integer,price bigint,tokens bigint,expected_need bigint) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
DECLARE jid text; gen bigint; avail bigint; frz bigint; need_float double precision; need bigint; stamp timestamptz; req jsonb; job_record jsonb;
BEGIN
 IF bioagent_funding.ensure_scope(uid)<>'accepting' THEN RAISE EXCEPTION 'funding_scope_denied'; END IF;
 SELECT generation INTO STRICT gen FROM bioagent_funding.scopes WHERE user_id=uid;
 SELECT available,frozen INTO STRICT avail,frz FROM public.user_wallets WHERE user_id=uid FOR UPDATE;
 IF pipeline IS NULL OR pipeline='' OR cpu IS NULL OR cpu<=0 OR memory_mb IS NULL OR memory_mb<=0 OR seconds IS NULL OR seconds<=0
 OR price IS NULL OR price<0 OR price>2147483647 OR tokens IS NULL OR tokens<0 OR tokens>2147483647 OR expected_need IS NULL THEN RAISE EXCEPTION 'funding_request_invalid'; END IF;
 need_float:=pg_catalog.ceil(((price::double precision + (5.0::double precision * cpu::double precision * (seconds::double precision / 3600.0::double precision))) + tokens::double precision) * 1.3::double precision);
 IF need_float='NaN'::double precision OR need_float='Infinity'::double precision OR need_float='-Infinity'::double precision OR need_float<1 OR need_float>=9223372036854775808::double precision THEN RAISE EXCEPTION 'funding_estimate_invalid'; END IF;
 need:=need_float::bigint;
 IF need<>expected_need OR avail<0 OR frz<0 OR avail>=need THEN RAISE EXCEPTION 'funding_insufficient_evidence_invalid'; END IF;
 jid:='fi_never_'||pg_catalog.replace(pg_catalog.gen_random_uuid()::text,'-','');
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(jid,378));
 IF EXISTS(SELECT 1 FROM public.jobs WHERE id=jid) OR EXISTS(SELECT 1 FROM public.task_bills WHERE job_id=jid)
 OR EXISTS(SELECT 1 FROM bioagent_funding.operations WHERE job_id=jid) OR EXISTS(SELECT 1 FROM public.wallet_ledger WHERE ref_id=jid) THEN RAISE EXCEPTION 'funding_fresh_identity_conflict'; END IF;
 stamp:=pg_catalog.clock_timestamp();
 req:=pg_catalog.jsonb_build_object('pipelineId',pipeline,'cpus',cpu,'memMb',memory_mb,'timeSec',seconds,'pipelinePriceFen',price,'tokenEstimateFen',tokens);
 INSERT INTO public.jobs(id,user_id,pipeline_id,adapter,status,cpus,mem_mb,time_sec,pipeline_price_fen,token_estimate_fen,error,ended_at,created_at,updated_at)
 VALUES(jid,uid,pipeline,'mock','failed',cpu,memory_mb,seconds,price,tokens,'insufficient_balance',stamp,stamp,stamp);
 SELECT pg_catalog.to_jsonb(j) INTO STRICT job_record FROM public.jobs j WHERE id=jid;
 INSERT INTO bioagent_funding.never_sent_jobs(job_id,user_id,protocol,scope_generation,reason,request_json,job_json,required_fen,available_fen,frozen_fen,created_at)
 VALUES(jid,uid,1,gen,'insufficient_balance',req,job_record,need,avail,frz,stamp);
 RETURN jid;
END
$body$;
REVOKE ALL ON ALL TABLES IN SCHEMA bioagent_funding FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA bioagent_funding FROM PUBLIC;
-- Runtime SELECT/operation-write/ensure_scope EXECUTE and legacy writer role
-- inventory require a separately reviewed DBA grant. Installer changes no ACLs
-- on existing application tables or credentials, and grants no runtime access.
