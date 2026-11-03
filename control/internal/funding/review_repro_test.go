package funding

import "testing"

func TestReviewImpossibleLedgerBalancesRejected(t *testing.T) {
	m := &Metadata{}
	validateSnapshot(m, []materialized{
		rows("identity", `{"id":"u"}`),
		rows("wallets", `{"user_id":"u","available":100,"frozen":0}`),
		rows("jobs", `{"id":"j","user_id":"u","status":"completed","bill_id":"b"}`),
		rows("bills", `{"id":"b","user_id":"u","job_id":"j","status":"settled","frozen_fen":100,"actual_fen":0}`),
		rows("ledger", `{"id":"l1","created_at":"2026-11-02T00:00:01Z","kind":"recharge","amount":100,"balance_available":100,"balance_frozen":0}`),
		rows("ledger", `{"id":"l2","created_at":"2026-11-02T00:00:02Z","kind":"freeze","ref_id":"b","amount":100,"balance_available":100,"balance_frozen":0}`),
		rows("ledger", `{"id":"l3","created_at":"2026-11-02T00:00:03Z","kind":"settle","ref_id":"b","amount":0,"balance_available":100,"balance_frozen":0}`),
	})
	t.Logf("impossible freeze balances: LedgerConsistent=%v NoOpenFunding=%v Discrepancies=%v", m.LedgerConsistent, m.NoOpenFunding, m.Discrepancies)
	if m.LedgerConsistent || m.NoOpenFunding {
		t.Fatal("invalid ledger accepted")
	}
}

func TestReviewWrongCloseKindRejected(t *testing.T) {
	m := &Metadata{}
	validateSnapshot(m, []materialized{
		rows("identity", `{"id":"u"}`),
		rows("wallets", `{"user_id":"u","available":100,"frozen":0}`),
		rows("jobs", `{"id":"j","user_id":"u","status":"completed","bill_id":"b"}`),
		rows("bills", `{"id":"b","user_id":"u","job_id":"j","status":"settled","frozen_fen":100,"actual_fen":0}`),
		rows("ledger", `{"id":"l1","created_at":"2026-11-02T00:00:01Z","kind":"recharge","amount":100,"balance_available":100,"balance_frozen":0}`),
		rows("ledger", `{"id":"l2","created_at":"2026-11-02T00:00:02Z","kind":"freeze","ref_id":"b","amount":100,"balance_available":0,"balance_frozen":100}`),
		rows("ledger", `{"id":"l3","created_at":"2026-11-02T00:00:03Z","kind":"forfeit","ref_id":"b","amount":0,"balance_available":100,"balance_frozen":0}`),
	})
	t.Logf("settled bill with forfeit ledger: LedgerConsistent=%v NoOpenFunding=%v Discrepancies=%v", m.LedgerConsistent, m.NoOpenFunding, m.Discrepancies)
	if m.LedgerConsistent || m.NoOpenFunding {
		t.Fatal("invalid ledger accepted")
	}
}
