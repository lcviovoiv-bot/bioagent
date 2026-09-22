package billing

import (
	"context"
	"testing"
)

func TestCreditIdempotent(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedTestUser(t, pool, 1000)

	first, err := Credit(ctx, pool, uid, CreditInput{
		AmountFen:      250,
		Note:           "微信支付到账",
		IdempotencyKey: "payment:pay_once",
	})
	if err != nil {
		t.Fatal(err)
	}
	if first.AlreadyCredited || first.Wallet.Available != 1250 {
		t.Fatalf("first credit %+v wallet %+v", first.AlreadyCredited, first.Wallet)
	}
	second, err := Credit(ctx, pool, uid, CreditInput{
		AmountFen:      250,
		Note:           "微信支付到账",
		IdempotencyKey: "payment:pay_once",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !second.AlreadyCredited || second.Wallet.Available != 1250 {
		t.Fatalf("second credit already=%v avail=%d", second.AlreadyCredited, second.Wallet.Available)
	}
	if second.Ledger == nil || second.Ledger.ID != first.Ledger.ID {
		t.Fatalf("ledger mismatch")
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM wallet_ledger WHERE user_id=$1 AND kind='recharge'`, uid).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("recharge rows=%d", n)
	}
}

func TestAdjustCreditDebitAndInsufficient(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	uid := seedTestUser(t, pool, 500)

	up, err := AdjustAvailable(ctx, pool, uid, 200, "运维调整：补差")
	if err != nil {
		t.Fatal(err)
	}
	if up.Wallet.Available != 700 || up.Wallet.Frozen != 0 || up.Ledger.Kind != "ops_adjust" || up.Ledger.AmountFen != 200 {
		t.Fatalf("credit adjust %+v %+v", up.Wallet, up.Ledger)
	}

	down, err := AdjustAvailable(ctx, pool, uid, -150, "运维调整：扣回")
	if err != nil {
		t.Fatal(err)
	}
	if down.Wallet.Available != 550 || down.Wallet.Frozen != 0 || down.Ledger.AmountFen != -150 {
		t.Fatalf("debit adjust %+v %+v", down.Wallet, down.Ledger)
	}

	_, err = AdjustAvailable(ctx, pool, uid, -10_000, "运维调整：过大")
	var bal *BalanceError
	if err == nil || !errorsAs(err, &bal) {
		t.Fatalf("want BalanceError, got %v", err)
	}
	if bal.NeedFen != 10_000 || bal.AvailableFen != 550 {
		t.Fatalf("balance %+v", bal)
	}
	w, err := GetWallet(ctx, pool, uid)
	if err != nil {
		t.Fatal(err)
	}
	if w.Available != 550 || w.Frozen != 0 {
		t.Fatalf("wallet changed on failed debit %+v", w)
	}
}

func errorsAs(err error, target **BalanceError) bool {
	if err == nil {
		return false
	}
	b, ok := err.(*BalanceError)
	if !ok {
		return false
	}
	*target = b
	return true
}
