package refundcore

import (
	"context"
	"database/sql"
	"errors"
	"reflect"
	"testing"
)

type fakeRow struct {
	values []any
	err    error
}

func (r fakeRow) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	if len(dest) != len(r.values) {
		return errors.New("bad fixture")
	}
	for i, v := range r.values {
		reflect.ValueOf(dest[i]).Elem().Set(reflect.ValueOf(v))
	}
	return nil
}

type fakeResult int64

func (r fakeResult) RowsAffected() (int64, error) { return int64(r), nil }

type fakeTx struct {
	calls                                []string
	existing                             *Reservation
	existingAfterInsert                  *Reservation
	insertConflict, updateMiss, holdMiss bool
	used                                 string
	available, held                      int64
	failHold                             bool
	committed, rolled                    bool
}

func (f *fakeTx) QueryRowContext(_ context.Context, q string, _ ...any) scanner {
	f.calls = append(f.calls, q)
	switch q {
	case lockPaymentAuthority:
		return fakeRow{values: []any{"inst"}}
	case lockRefundAuthority:
		return fakeRow{values: []any{true, "epoch"}}
	case lockPayment:
		return fakeRow{values: []any{"uid", "inst", "control:inst:uid", int64(1000)}}
	case lockRefund:
		r := f.existing
		if r == nil && f.insertConflict {
			for _, call := range f.calls {
				if call == insertRefund {
					r = f.existingAfterInsert
					break
				}
			}
		}
		if r == nil {
			return fakeRow{err: sql.ErrNoRows}
		}
		return fakeRow{values: []any{r.RefundKey, r.PaymentKey, r.UserID, r.MerchantRequestID, r.Status, r.AmountFen}}
	case sumRefunds:
		return fakeRow{values: []any{f.used}}
	case lockWallet:
		return fakeRow{values: []any{f.available, f.held}}
	default:
		return fakeRow{err: errors.New("unexpected query")}
	}
}
func (f *fakeTx) ExecContext(_ context.Context, q string, _ ...any) (result, error) {
	f.calls = append(f.calls, q)
	if q == insertHold && f.failHold {
		return nil, errors.New("simulated failure")
	}
	if (q == insertRefund && f.insertConflict) || (q == updateWallet && f.updateMiss) || (q == insertHold && f.holdMiss) {
		return fakeResult(0), nil
	}
	return fakeResult(1), nil
}
func TestUniqueConflictRereadsAndWalletCASFailureRollsBack(t *testing.T) {
	c, tx := fixture()
	in := input()
	tx.insertConflict = true
	tx.existingAfterInsert = &Reservation{in.RefundKey, in.PaymentKey, in.UserID, in.MerchantRequestID, "reserved", in.AmountFen}
	if _, e := c.Reserve(context.Background(), in); e != nil || !tx.committed {
		t.Fatal("same-key conflict must replay")
	}
	for _, q := range tx.calls {
		if q == updateWallet || q == insertHold {
			t.Fatal("conflict replay must not hold twice")
		}
	}
	c, tx = fixture()
	tx.updateMiss = true
	if _, e := c.Reserve(context.Background(), input()); !errors.Is(e, ErrInvariant) || tx.committed || !tx.rolled {
		t.Fatal("wallet CAS failure must rollback")
	}
	c, tx = fixture()
	tx.holdMiss = true
	if _, e := c.Reserve(context.Background(), input()); !errors.Is(e, ErrInvariant) || tx.committed || !tx.rolled {
		t.Fatal("missing hold insertion must rollback")
	}
	c, tx = fixture()
	tx.insertConflict = true
	if _, e := c.Reserve(context.Background(), input()); !errors.Is(e, ErrConflict) || tx.committed {
		t.Fatal("missing conflict winner must reject")
	}
	c, tx = fixture()
	tx.insertConflict = true
	tx.existingAfterInsert = &Reservation{in.RefundKey, in.PaymentKey, in.UserID, in.MerchantRequestID, "reserved", in.AmountFen + 1}
	if _, e := c.Reserve(context.Background(), in); !errors.Is(e, ErrConflict) || tx.committed {
		t.Fatal("different conflict winner must reject")
	}
}
func (f *fakeTx) Commit() error   { f.calls = append(f.calls, "commit"); f.committed = true; return nil }
func (f *fakeTx) Rollback() error { f.rolled = true; return nil }

type fakeStore struct {
	tx    *fakeTx
	calls int
}

func (s *fakeStore) begin(context.Context) (transaction, error) { s.calls++; return s.tx, nil }
func input() Request {
	return Request{RefundKey: "refund-1", PaymentKey: "payment:1", UserID: "uid", RecipientSubject: "control:inst:uid", MerchantRequestID: "request-1", AmountFen: 400}
}
func fixture() (*Core, *fakeTx) {
	tx := &fakeTx{used: "0", available: 1000}
	return &Core{store: &fakeStore{tx: tx}, enabled: true, epoch: "epoch"}, tx
}
func TestPublicCoreIsDisabledAndProviderIsUnavailable(t *testing.T) {
	c := NewDisabled(nil)
	if _, e := c.Reserve(context.Background(), input()); !errors.Is(e, ErrDisabled) {
		t.Fatal(e)
	}
	if !errors.Is(c.ClaimDispatch(context.Background(), "x"), ErrProviderUnavailable) || !errors.Is(c.ApplyProviderResult(context.Background(), "x"), ErrProviderUnavailable) {
		t.Fatal("provider path enabled")
	}
}
func TestNewReservationUsesRequiredLockAndWriteOrder(t *testing.T) {
	c, tx := fixture()
	r, e := c.Reserve(context.Background(), input())
	if e != nil || r.Status != "reserved" || !tx.committed {
		t.Fatalf("%+v %v", r, e)
	}
	want := []string{lockPaymentAuthority, lockRefundAuthority, lockPayment, lockRefund, sumRefunds, insertRefund, lockWallet, updateWallet, insertHold, "commit"}
	if !reflect.DeepEqual(tx.calls, want) {
		t.Fatalf("unexpected order %#v", tx.calls)
	}
}
func TestReplayBeforeQuotaAndNoSecondHold(t *testing.T) {
	c, tx := fixture()
	in := input()
	tx.used = "1000"
	tx.existing = &Reservation{in.RefundKey, in.PaymentKey, in.UserID, in.MerchantRequestID, "reserved", in.AmountFen}
	if _, e := c.Reserve(context.Background(), in); e != nil {
		t.Fatal(e)
	}
	want := []string{lockPaymentAuthority, lockRefundAuthority, lockPayment, lockRefund, "commit"}
	if !reflect.DeepEqual(tx.calls, want) {
		t.Fatal("replay counted or rewrote hold")
	}
}
func TestConflictsAmountsAndRollback(t *testing.T) {
	c, tx := fixture()
	badSubject := input()
	badSubject.UserID = "ambiguous:user"
	if _, e := c.Reserve(context.Background(), badSubject); !errors.Is(e, ErrInvalid) || tx.committed {
		t.Fatal("ambiguous subject identifier must reject")
	}
	for _, amount := range []int64{-1, 0, 1001, 5000001} {
		c, tx := fixture()
		in := input()
		in.AmountFen = amount
		if _, e := c.Reserve(context.Background(), in); e == nil || tx.committed {
			t.Fatalf("accepted %d", amount)
		}
	}
	c, tx = fixture()
	tx.used = "601"
	if _, e := c.Reserve(context.Background(), input()); !errors.Is(e, ErrInsufficient) || tx.committed {
		t.Fatal("quota must reject")
	}
	c, tx = fixture()
	tx.failHold = true
	if _, e := c.Reserve(context.Background(), input()); e == nil || tx.committed || !tx.rolled {
		t.Fatal("failed hold must rollback")
	}
	c, tx = fixture()
	in := input()
	tx.existing = &Reservation{in.RefundKey, "another-payment", in.UserID, in.MerchantRequestID, "reserved", in.AmountFen}
	if _, e := c.Reserve(context.Background(), in); !errors.Is(e, ErrConflict) || tx.committed {
		t.Fatal("cross payment key must conflict")
	}
}
