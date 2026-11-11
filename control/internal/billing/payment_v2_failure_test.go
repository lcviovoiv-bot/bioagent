package billing

import (
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/testfunding"
)

func TestPaymentV2CrossRecipientRaceAndAtomicFailure(t *testing.T) {
	pool, installer := testfunding.PoolWithInstaller(t, "BIOGENIUS_GO_TEST_DATABASE_URL")
	ctx := context.Background()
	t.Setenv("BIOAGENT_PAYMENT_WRITER_EPOCH", "atomic-test")
	var epoch string
	var enabled bool
	if err := pool.QueryRow(ctx, `SELECT active_writer_epoch,credits_enabled FROM payment_authority WHERE singleton=1`).Scan(&epoch, &enabled); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `UPDATE payment_authority SET active_writer_epoch=$1,credits_enabled=$2 WHERE singleton=1`, epoch, enabled)
	})
	if _, err := pool.Exec(ctx, `UPDATE payment_authority SET active_writer_epoch='atomic-test',credits_enabled=true WHERE singleton=1`); err != nil {
		t.Fatal(err)
	}
	a := seedTestUser(t, pool, 0)
	b := seedTestUser(t, pool, 0)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM payment_receipts_v2 WHERE user_id=ANY($1::text[])`, []string{a, b})
	})
	ba, err := ResolvePaymentRecipient(ctx, pool, a)
	if err != nil {
		t.Fatal(err)
	}
	bb, err := ResolvePaymentRecipient(ctx, pool, b)
	if err != nil {
		t.Fatal(err)
	}
	in := PaymentCreditInput{PaymentBinding: *ba, PaymentKey: "race:" + a, AmountFen: 10000, Currency: "CNY", Mode: "live", Provider: "wechat", MerchantID: "test-merchant", ProviderTransactionID: "race-tx-" + a}
	race := func(x, y PaymentCreditInput) {
		t.Helper()
		start := make(chan struct{})
		results := make(chan error, 2)
		var wg sync.WaitGroup
		for _, input := range []PaymentCreditInput{x, y} {
			wg.Add(1)
			go func(v PaymentCreditInput) {
				defer wg.Done()
				<-start
				_, _, e := CreditPaymentV2(ctx, pool, v)
				results <- e
			}(input)
		}
		close(start)
		wg.Wait()
		close(results)
		success, conflict := 0, 0
		for e := range results {
			if e == nil {
				success++
			} else if errors.Is(e, ErrPaymentConflict) {
				conflict++
			} else {
				t.Fatal(e)
			}
		}
		if success != 1 || conflict != 1 {
			t.Fatalf("race: success=%d conflict=%d", success, conflict)
		}
	}
	other := in
	other.PaymentBinding = *bb
	race(in, other)
	w1, err := GetWallet(ctx, pool, a)
	if err != nil {
		t.Fatal(err)
	}
	w2, err := GetWallet(ctx, pool, b)
	if err != nil {
		t.Fatal(err)
	}
	if w1.Available+w2.Available != 10000 {
		t.Fatalf("cross-recipient double credit: %+v %+v", w1, w2)
	}
	// Distinct keys claiming the same provider transaction must also choose one winner.
	in.PaymentKey = "provider-race:" + a
	in.ProviderTransactionID = "provider-race-tx-" + a
	other = in
	other.PaymentKey += "-other"
	race(in, other)
	var total int64
	if err := pool.QueryRow(ctx, `SELECT sum(available) FROM user_wallets WHERE user_id=ANY($1::text[])`, []string{a, b}).Scan(&total); err != nil || total != 20000 {
		t.Fatalf("provider race total=%d err=%v", total, err)
	}
	// Fail ledger insertion after wallet UPDATE, exercising rollback of all three effects.
	name := "fail_" + a
	sql := `CREATE FUNCTION ` + name + `() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.user_id=TG_ARGV[0] THEN RAISE EXCEPTION 'injected ledger failure'; END IF; RETURN NEW; END $$`
	if _, err := installer.Exec(ctx, sql); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = installer.Exec(ctx, `DROP TRIGGER IF EXISTS `+name+` ON wallet_ledger`)
		_, _ = installer.Exec(ctx, `DROP FUNCTION IF EXISTS `+name+`()`)
	})
	if _, err := installer.Exec(ctx, `CREATE TRIGGER `+name+` BEFORE INSERT ON wallet_ledger FOR EACH ROW EXECUTE FUNCTION `+name+`('`+a+`')`); err != nil {
		t.Fatal(err)
	}
	failed := in
	failed.PaymentKey = "failure:" + a
	failed.ProviderTransactionID = "failure-tx-" + a
	if _, _, err := CreditPaymentV2(ctx, pool, failed); err == nil {
		t.Fatal("injected failure unexpectedly committed")
	}
	if err := pool.QueryRow(ctx, `SELECT sum(available) FROM user_wallets WHERE user_id=ANY($1::text[])`, []string{a, b}).Scan(&total); err != nil || total != 20000 {
		t.Fatalf("wallet update escaped rollback: %d %v", total, err)
	}
	receipt, err := LookupPaymentV2(ctx, pool, *ba, failed.PaymentKey)
	if err != nil || receipt != nil {
		t.Fatalf("failed receipt survived: %+v %v", receipt, err)
	}
	if _, err := installer.Exec(ctx, `DROP TRIGGER `+name+` ON wallet_ledger`); err != nil {
		t.Fatal(err)
	}
	if _, replayed, err := CreditPaymentV2(ctx, pool, failed); err != nil || replayed {
		t.Fatalf("rollback poisoned retry: replayed=%v err=%v", replayed, err)
	}
	if err := pool.QueryRow(ctx, `SELECT sum(available) FROM user_wallets WHERE user_id=ANY($1::text[])`, []string{a, b}).Scan(&total); err != nil || total != 30000 {
		t.Fatalf("retry total=%d %v", total, err)
	}
}
