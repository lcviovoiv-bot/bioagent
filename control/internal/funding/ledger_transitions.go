package funding

import (
	"math/big"
	"time"
)

// created_at is not a sequence: equal timestamps cannot establish write order.
// Never invent a sequence from random ledger IDs. Such history needs reconciliation.
func validateLedgerTransitions(items []materialized, bills map[string]map[string]any, wallet map[string]any, issue func(string)) {
	available, frozen := new(big.Int), new(big.Int)
	seen := map[string]bool{}
	active := map[string]bool{}
	var previous time.Time
	for _, item := range items {
		if item.section != "ledger" {
			continue
		}
		r := item.value
		id, _ := r["id"].(string)
		stamp, _ := r["created_at"].(string)
		now, err := time.Parse(time.RFC3339Nano, stamp)
		if err != nil || (!previous.IsZero() && !now.After(previous)) {
			issue("ledger_order_unproven")
		}
		previous = now
		if id == "" || seen[id] {
			issue("ledger_identity_ambiguous")
		}
		seen[id] = true
		n, err := number(r, "amount")
		if err != nil {
			issue("ledger_transition_amount_invalid")
			continue
		}
		ref, _ := r["ref_id"].(string)
		switch r["kind"] {
		case "recharge":
			if n.Sign() <= 0 {
				issue("recharge_amount_invalid")
			}
			available.Add(available, n)
		case "ops_adjust":
			available.Add(available, n)
		case "freeze":
			if n.Sign() < 0 || active[ref] {
				issue("freeze_transition_invalid")
			}
			active[ref] = true
			available.Sub(available, n)
			frozen.Add(frozen, n)
		case "settle", "forfeit":
			b, ok := bills[ref]
			if !ok || !active[ref] {
				issue("close_without_prior_freeze")
				continue
			}
			reserved, e := number(b, "frozen_fen")
			if e != nil || n.Sign() < 0 || n.Cmp(reserved) > 0 {
				issue("close_transition_invalid")
				continue
			}
			available.Add(available, new(big.Int).Sub(reserved, n))
			frozen.Sub(frozen, reserved)
			delete(active, ref)
		default:
			issue("ledger_transition_kind_unknown")
		}
		a, ae := number(r, "balance_available")
		f, fe := number(r, "balance_frozen")
		if available.Sign() < 0 || frozen.Sign() < 0 || ae != nil || fe != nil || (ae == nil && a.Cmp(available) != 0) || (fe == nil && f.Cmp(frozen) != 0) {
			issue("ledger_running_balance_mismatch")
		}
	}
	if wallet != nil {
		a, ae := number(wallet, "available")
		f, fe := number(wallet, "frozen")
		if ae != nil || fe != nil || (ae == nil && a.Cmp(available) != 0) || (fe == nil && f.Cmp(frozen) != 0) {
			issue("ledger_final_balance_mismatch")
		}
	}
}
