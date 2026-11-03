package funding

import (
	"strings"
	"testing"
)

func coherentHistory() []materialized {
	return []materialized{
		rows("wallets", `{"available":80,"frozen":0}`),
		rows("jobs", `{"id":"j","status":"completed","bill_id":"b"}`),
		rows("bills", `{"id":"b","job_id":"j","status":"settled","frozen_fen":100,"actual_fen":20}`),
		rows("ledger", `{"id":"1","created_at":"2026-11-02T00:00:01Z","kind":"recharge","amount":100,"balance_available":100,"balance_frozen":0}`),
		rows("ledger", `{"id":"2","created_at":"2026-11-02T00:00:02Z","kind":"freeze","ref_id":"b","amount":100,"balance_available":0,"balance_frozen":100}`),
		rows("ledger", `{"id":"3","created_at":"2026-11-02T00:00:03Z","kind":"settle","ref_id":"b","amount":20,"balance_available":80,"balance_frozen":0}`),
	}
}
func TestSnapshotCoherentTransitionsRemainAccepted(t *testing.T) {
	for _, kind := range []string{"settle", "forfeit"} {
		items := coherentHistory()
		if kind == "forfeit" {
			items[2].value["status"] = "forfeit"
			items[5].value["kind"] = "forfeit"
		}
		m := &Metadata{}
		validateSnapshot(m, items)
		if !m.LedgerConsistent || !m.NoOpenFunding {
			t.Fatalf("valid %s: %v", kind, m.Discrepancies)
		}
	}
}
func TestSnapshotTransitionFailuresRemainBlocked(t *testing.T) {
	cases := []struct {
		name   string
		mutate func([]materialized)
		want   string
	}{
		{"balance", func(x []materialized) { x[4].value["balance_available"] = "100" }, "ledger_running_balance_mismatch"},
		{"kind", func(x []materialized) { x[5].value["kind"] = "forfeit" }, "close_kind_status_mismatch"},
		{"same timestamp", func(x []materialized) { x[5].value["created_at"] = x[4].value["created_at"] }, "ledger_order_unproven"},
		{"missing timestamp", func(x []materialized) { delete(x[4].value, "created_at") }, "ledger_order_unproven"},
		{"reverse", func(x []materialized) { x[4], x[5] = x[5], x[4] }, "close_without_prior_freeze"},
		{"overcharge", func(x []materialized) { x[5].value["amount"] = "101" }, "close_transition_invalid"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			x := coherentHistory()
			tc.mutate(x)
			m := &Metadata{}
			validateSnapshot(m, x)
			if m.NoOpenFunding || m.LedgerConsistent || !strings.Contains(strings.Join(m.Discrepancies, ","), tc.want) {
				t.Fatalf("%v", m)
			}
		})
	}
}
