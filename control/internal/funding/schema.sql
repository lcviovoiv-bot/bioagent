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

CREATE FUNCTION bioagent_funding.money_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $body$
DECLARE uid text; current_state text;
BEGIN
 IF TG_OP='UPDATE' AND OLD.user_id IS DISTINCT FROM NEW.user_id THEN RAISE EXCEPTION 'funding_owner_immutable'; END IF;
 IF TG_OP='DELETE' THEN uid:=OLD.user_id; ELSE uid:=NEW.user_id; END IF;
 SELECT state INTO current_state FROM bioagent_funding.scopes WHERE user_id=uid FOR UPDATE;
 IF NOT FOUND OR current_state IS DISTINCT FROM 'accepting' THEN RAISE EXCEPTION 'funding_scope_denied'; END IF;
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
REVOKE ALL ON ALL TABLES IN SCHEMA bioagent_funding FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA bioagent_funding FROM PUBLIC;
-- Runtime SELECT/operation-write/ensure_scope EXECUTE and legacy writer role
-- inventory require a separately reviewed DBA grant. Installer changes no ACLs
-- on existing application tables or credentials, and grants no runtime access.
