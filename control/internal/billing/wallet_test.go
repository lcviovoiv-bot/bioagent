package billing

import (
	"errors"
	"testing"
)

func TestFreezeRejectsInsufficientAndKeepsAvailable(t *testing.T) {
	w := Wallet{AvailableFen: 10}
	bill := Bill{ID: "b1", UserID: "u", JobID: "j"}
	if _, err := Freeze(&w, &bill, 42, ""); !errors.Is(err, ErrInsufficientBalance) {
		t.Fatalf("err=%v", err)
	}
	if w.AvailableFen != 10 || w.FrozenFen != 0 {
		t.Fatalf("wallet=%+v", w)
	}
	if bill.Status != "" {
		t.Fatalf("bill mutated: %+v", bill)
	}
}

func TestForfeitDoesNotZeroAvailable(t *testing.T) {
	w := Wallet{AvailableFen: 5000}
	bill := Bill{ID: "b1", UserID: "u", JobID: "j"}
	if _, err := Freeze(&w, &bill, 600, ""); err != nil {
		t.Fatal(err)
	}
	availableBefore := w.AvailableFen
	if availableBefore <= 0 || availableBefore >= 5000 {
		t.Fatalf("available=%d", availableBefore)
	}
	entry, wrote, err := Forfeit(&w, &bill, 50, "")
	if err != nil || !wrote {
		t.Fatalf("wrote=%v err=%v", wrote, err)
	}
	if w.AvailableFen == 0 || w.AvailableFen < availableBefore {
		t.Fatalf("available=%d before=%d", w.AvailableFen, availableBefore)
	}
	if w.FrozenFen != 0 || bill.Status != StatusForfeit || entry.Kind != KindForfeit {
		t.Fatalf("wallet=%+v bill=%+v entry=%+v", w, bill, entry)
	}
	if _, wrote, err := Forfeit(&w, &bill, 50, ""); err != nil || wrote {
		t.Fatalf("second forfeit wrote=%v err=%v", wrote, err)
	}
}

func TestSettleCapsOverflow(t *testing.T) {
	w := Wallet{AvailableFen: 8000}
	bill := Bill{ID: "b1", UserID: "u", JobID: "j"}
	if _, err := Freeze(&w, &bill, 42, ""); err != nil {
		t.Fatal(err)
	}
	leftover := w.AvailableFen
	entry, wrote, err := Settle(&w, &bill, bill.FrozenFen+5000, "")
	if err != nil || !wrote {
		t.Fatalf("wrote=%v err=%v", wrote, err)
	}
	if w.AvailableFen != leftover || w.FrozenFen != 0 {
		t.Fatalf("wallet=%+v leftover=%d", w, leftover)
	}
	if bill.ActualFen != 42 || bill.Status != StatusSettled || entry.AmountFen != 42 {
		t.Fatalf("bill=%+v entry=%+v", bill, entry)
	}
	if _, wrote, err := Settle(&w, &bill, 1, ""); err != nil || wrote {
		t.Fatalf("second settle wrote=%v err=%v", wrote, err)
	}
	if w.AvailableFen != leftover {
		t.Fatalf("available changed on idempotent settle: %d", w.AvailableFen)
	}
}
