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
	if len(matches) != 5 {
		return ErrNotReady
	}
	for _, match := range matches {
		var body, path string
		var secure bool
		var count int
		err := q.QueryRow(c, `SELECT count(*) OVER(),p.prosrc,p.prosecdef,pg_catalog.array_to_string(p.proconfig,',')
 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='bioagent_funding' AND p.proname=$1`, match[1]).Scan(&count, &body, &secure, &path)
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
	return nil
}
