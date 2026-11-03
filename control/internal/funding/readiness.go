package funding

import (
	"context"
	"regexp"
	"strings"
)

func compact(s string) string { return strings.Join(strings.Fields(s), " ") }

var bodies = regexp.MustCompile(`(?s)CREATE FUNCTION bioagent_funding\.([a-z_]+)\([^;]*?AS \$body\$(.*?)\$body\$;`)

// Exact compiled function bodies, search_path and ALWAYS triggers are checked
// on every authority boundary. A schema/version marker alone is insufficient.
func AssertSchema(c context.Context, q Reader) error {
	matches := bodies.FindAllStringSubmatch(SchemaSQL, -1)
	if len(matches) != 7 {
		return ErrNotReady
	}
	signatures := map[string]string{"scope_guard": "", "ensure_scope": "text", "money_guard": "", "immutable_guard": "", "operation_guard": "", "validate_job_reference": "text, text", "create_insufficient_job": "text, text, integer, integer, integer, bigint, bigint, bigint"}
	for _, match := range matches {
		var body, path, args, returns, language string
		var secure bool
		var count int
		err := q.QueryRow(c, `SELECT count(*) OVER(),p.prosrc,p.prosecdef,pg_catalog.array_to_string(p.proconfig,','),pg_catalog.oidvectortypes(p.proargtypes),pg_catalog.format_type(p.prorettype,NULL),(SELECT lanname FROM pg_catalog.pg_language WHERE oid=p.prolang)
 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='bioagent_funding' AND p.proname=$1`, match[1]).Scan(&count, &body, &secure, &path, &args, &returns, &language)
		expectedReturn := "trigger"
		if match[1] == "ensure_scope" || match[1] == "create_insufficient_job" {
			expectedReturn = "text"
		}
		if match[1] == "validate_job_reference" {
			expectedReturn = "void"
		}
		if args != signatures[match[1]] || returns != expectedReturn || language != "plpgsql" {
			return ErrNotReady
		}
		if err != nil || count != 1 || !secure || path != "search_path=pg_catalog" || compact(body) != compact(match[2]) {
			return ErrNotReady
		}
	}
	triggers := []struct {
		table, name, function string
		kind                  int
	}{
		{"bioagent_funding.scopes", "scope_guard", "scope_guard", 31},
		{"public.user_wallets", "funding_money_guard", "money_guard", 31},
		{"public.task_bills", "funding_money_guard", "money_guard", 31},
		{"public.wallet_ledger", "funding_money_guard", "money_guard", 31},
		{"public.jobs", "funding_money_guard", "money_guard", 31},
		{"public.plan_confirms", "funding_money_guard", "money_guard", 31},
		{"bioagent_funding.operations", "operation_guard", "operation_guard", 31},
		{"bioagent_funding.snapshots", "snapshot_immutable", "immutable_guard", 27},
		{"bioagent_funding.snapshot_items", "snapshot_item_immutable", "immutable_guard", 27},
		{"bioagent_funding.never_sent_jobs", "never_sent_immutable", "immutable_guard", 27},
	}
	for _, t := range triggers {
		var ok bool
		err := q.QueryRow(c, `SELECT count(*)=1 FROM pg_catalog.pg_trigger t
 JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE t.tgrelid=pg_catalog.to_regclass($1) AND t.tgname=$2 AND t.tgenabled='A'
 AND NOT t.tgisinternal AND t.tgtype=$3 AND t.tgqual IS NULL AND t.tgnargs=0
 AND n.nspname='bioagent_funding' AND p.proname=$4`, t.table, t.name, t.kind, t.function).Scan(&ok)
		if err != nil || !ok {
			return ErrNotReady
		}
	}
	var columns string
	if err := q.QueryRow(c, `SELECT string_agg(attname||':'||pg_catalog.format_type(atttypid,atttypmod)||':'||attnotnull::text,',' ORDER BY attnum) FROM pg_catalog.pg_attribute WHERE attrelid=pg_catalog.to_regclass('bioagent_funding.never_sent_jobs') AND attnum>0 AND NOT attisdropped`).Scan(&columns); err != nil || columns != "job_id:text:true,user_id:text:true,protocol:integer:true,scope_generation:bigint:true,reason:text:true,request_json:jsonb:true,job_json:jsonb:true,required_fen:bigint:true,available_fen:bigint:true,frozen_fen:bigint:true,created_at:timestamp with time zone:true" {
		return ErrNotReady
	}
	var primary bool
	if q.QueryRow(c, `SELECT count(*)=1 FROM pg_catalog.pg_constraint WHERE conrelid=pg_catalog.to_regclass('bioagent_funding.never_sent_jobs') AND contype='p' AND conkey=ARRAY[1]::smallint[] AND convalidated`).Scan(&primary) != nil || !primary {
		return ErrNotReady
	}
	return nil
}
