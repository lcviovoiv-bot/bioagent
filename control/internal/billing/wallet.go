// Package billing is the in-memory wallet invariant used by the control plane.
// Settle charges min(actual, frozen) and refunds the rest. Overflow never debits available.
// Forfeit never zeroes a leftover available balance.
package billing

import "errors"

const (
	StatusRunning = "running"
	StatusSettled = "settled"
	StatusForfeit = "forfeit"

	KindFreeze   = "freeze"
	KindSettle   = "settle"
	KindForfeit  = "forfeit"
	KindRecharge = "recharge"
	KindGrant    = "grant"
)

var (
	ErrInsufficientBalance = errors.New("insufficient balance")
	ErrBillMissing         = errors.New("bill missing")
	ErrBadAmount           = errors.New("amount must be a positive integer")
)

// Wallet is available and frozen fen for one user.
type Wallet struct {
	AvailableFen int64 `json:"availableFen"`
	FrozenFen    int64 `json:"frozenFen"`
}

// Bill is the 1:1 charge record for a job.
type Bill struct {
	ID          string
	UserID      string
	JobID       string
	EstimateFen int64
	FrozenFen   int64
	ActualFen   int64
	Status      string
}

// LedgerEntry is an append-only wallet line.
type LedgerEntry struct {
	UserID            string `json:"userId"`
	BillID            string `json:"billId,omitempty"`
	Kind              string `json:"kind"`
	AmountFen         int64  `json:"amountFen"`
	AvailableAfterFen int64  `json:"availableAfterFen"`
	FrozenAfterFen    int64  `json:"frozenAfterFen"`
	Note              string `json:"note"`
}

// Freeze moves need fen from available to frozen. On failure the wallet is unchanged.
func Freeze(w *Wallet, bill *Bill, need int64, note string) (LedgerEntry, error) {
	if w == nil || bill == nil {
		return LedgerEntry{}, ErrBillMissing
	}
	if need <= 0 {
		return LedgerEntry{}, ErrBadAmount
	}
	if w.AvailableFen < need {
		return LedgerEntry{}, ErrInsufficientBalance
	}
	w.AvailableFen -= need
	w.FrozenFen += need
	bill.EstimateFen = need
	bill.FrozenFen = need
	bill.Status = StatusRunning
	bill.ActualFen = 0
	return ledger(w, bill, KindFreeze, need, note), nil
}

// Settle releases this bill's freeze. actualFen above frozen is not taken from available.
// A bill that is already settled is left unchanged and written is false.
func Settle(w *Wallet, bill *Bill, actualFen int64, note string) (LedgerEntry, bool, error) {
	if w == nil || bill == nil || bill.ID == "" {
		return LedgerEntry{}, false, ErrBillMissing
	}
	if bill.Status == StatusSettled {
		return LedgerEntry{}, false, nil
	}
	if actualFen < 0 {
		actualFen = 0
	}
	charge := actualFen
	if charge > bill.FrozenFen {
		charge = bill.FrozenFen
	}
	refund := bill.FrozenFen - charge
	w.AvailableFen += refund
	w.FrozenFen -= bill.FrozenFen
	if w.FrozenFen < 0 {
		w.FrozenFen = 0
	}
	bill.ActualFen = charge
	bill.Status = StatusSettled
	if note == "" {
		if actualFen > bill.FrozenFen {
			note = "精准结算（仅冻结核，溢出不扣可用）"
		} else {
			note = "精准结算（多退）"
		}
	}
	return ledger(w, bill, KindSettle, charge, note), true, nil
}

// Forfeit settles accrued usage from the freeze and returns the remainder to available.
// It never sets available to zero by itself. Already settled or forfeited bills are no-ops.
func Forfeit(w *Wallet, bill *Bill, actualFen int64, note string) (LedgerEntry, bool, error) {
	if w == nil || bill == nil || bill.ID == "" {
		return LedgerEntry{}, false, ErrBillMissing
	}
	if bill.Status == StatusForfeit || bill.Status == StatusSettled {
		return LedgerEntry{}, false, nil
	}
	if actualFen < 0 {
		actualFen = 0
	}
	charge := actualFen
	if charge > bill.FrozenFen {
		charge = bill.FrozenFen
	}
	refund := bill.FrozenFen - charge
	w.AvailableFen += refund
	w.FrozenFen -= bill.FrozenFen
	if w.FrozenFen < 0 {
		w.FrozenFen = 0
	}
	bill.ActualFen = charge
	bill.Status = StatusForfeit
	if note == "" {
		note = "欠费熔断结算，未清零可用余额"
	}
	return ledger(w, bill, KindForfeit, charge, note), true, nil
}

// Recharge credits available and appends a ledger line. It does not touch frozen.
func Recharge(w *Wallet, userID string, amountFen int64, note string) (LedgerEntry, error) {
	if w == nil {
		return LedgerEntry{}, ErrBillMissing
	}
	if amountFen <= 0 {
		return LedgerEntry{}, ErrBadAmount
	}
	w.AvailableFen += amountFen
	if note == "" {
		note = "充值"
	}
	return LedgerEntry{
		UserID:            userID,
		Kind:              KindRecharge,
		AmountFen:         amountFen,
		AvailableAfterFen: w.AvailableFen,
		FrozenAfterFen:    w.FrozenFen,
		Note:              note,
	}, nil
}

func ledger(w *Wallet, bill *Bill, kind string, amount int64, note string) LedgerEntry {
	return LedgerEntry{
		UserID:            bill.UserID,
		BillID:            bill.ID,
		Kind:              kind,
		AmountFen:         amount,
		AvailableAfterFen: w.AvailableFen,
		FrozenAfterFen:    w.FrozenFen,
		Note:              note,
	}
}
