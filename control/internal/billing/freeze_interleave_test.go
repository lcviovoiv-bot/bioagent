package billing

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/auth"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/funding"
)

// WB4S — real transaction interleaving evidence. These tests run against the
// SAME isolated PostgreSQL instance as the WB4R freeze-replay suite (they share
// the wb4rPool / wb4rSetup helpers) and assert wallet conservation plus exact
// bill/ledger row counts under genuine concurrency:
//
//   - concurrent first-time freeze (insert-first arbiter)
//   - freeze replay racing settle / forfeit on the same bill
//   - cross-owner concurrent first freeze
//   - same-amount / different-request replay rejection
//   - response-lost retry (freeze AND settle/forfeit)
//
// They are the transaction evidence for the Go↔TS ledger contract; SQL mocks
// are not accepted here.

const interleaveRounds = 25

// freezeReqBody builds the exact JSON the Next side posts to /v1/wallet/freeze.
func freezeReqBody(jobID string, pipelinePriceFen, cpus, timeSec, tokenFen int64) string {
	return fmt.Sprintf(`{"jobId":%q,"pipelinePriceFen":%d,"cpus":%d,"timeSec":%d,"tokenEstimateFen":%d}`,
		jobID, pipelinePriceFen, cpus, timeSec, tokenFen)
}

// postRaw issues a request against the real mux (session + optional service
// token) and returns status + decoded body without asserting anything.
func (e *wb4rEnv) postRaw(path string, body string, session bool, serviceToken bool) (int, map[string]any) {
	var payload *bytes.Reader
	if body == "" {
		payload = bytes.NewReader(nil)
	} else {
		payload = bytes.NewReader([]byte(body))
	}
	req := httptest.NewRequest(http.MethodPost, path, payload)
	req.Header.Set("Content-Type", "application/json")
	if session {
		req.Header.Set("Cookie", e.session)
	}
	if serviceToken {
		req.Header.Set("X-Biogenius-Service-Token", wb4rToken)
	}
	rec := httptest.NewRecorder()
	e.server.Config.Handler.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.NewDecoder(rec.Body).Decode(&out)
	if out == nil {
		out = map[string]any{}
	}
	return rec.Code, out
}

// settleRaw posts an internal settle (service token) for a job.
func (e *wb4rEnv) settleRaw(jobID string, actualFen int64) (int, map[string]any) {
	return e.postRaw("/v1/internal/wallet/settle", fmt.Sprintf(`{"jobId":%q,"actualFen":%d}`, jobID, actualFen), false, true)
}

// forfeitRaw posts an internal forfeit (service token) for a job.
func (e *wb4rEnv) forfeitRaw(jobID string, actualFen int64) (int, map[string]any) {
	return e.postRaw("/v1/internal/wallet/forfeit", fmt.Sprintf(`{"jobId":%q,"actualFen":%d}`, jobID, actualFen), false, true)
}

// TestSettleRacingForfeitSingleFinalize is the settle/forfeit interleave: both
// finalize paths race on the same running bill. Exactly one of them may move
// the wallet; the other is idempotent. Never a double refund or double ledger.
func TestSettleRacingForfeitSingleFinalize(t *testing.T) {
	e := wb4rSetup(t)
	const fund = int64(40000)
	if err := e.resetWalletAndRows(t, fund); err != nil {
		t.Fatal(err)
	}

	for round := 0; round < interleaveRounds; round++ {
		jobID := fmt.Sprintf("wb4s-settle-forfeit-%d-%d", time.Now().UnixNano(), round)
		if code, _ := e.freeze(t, jobID, 1000, 2, 30, 15, true); code != http.StatusOK {
			t.Fatalf("round %d freeze status=%d", round, code)
		}

		var wg sync.WaitGroup
		wg.Add(2)
		var settleCode, forfeitCode int
		go func() { defer wg.Done(); settleCode, _ = e.settleRaw(jobID, 900) }()
		go func() { defer wg.Done(); forfeitCode, _ = e.forfeitRaw(jobID, 0) }()
		wg.Wait()

		// Both finalize calls must resolve without a second wallet movement.
		if settleCode != http.StatusOK && settleCode != http.StatusConflict {
			t.Fatalf("round %d settle status=%d", round, settleCode)
		}
		if forfeitCode != http.StatusOK && forfeitCode != http.StatusConflict {
			t.Fatalf("round %d forfeit status=%d", round, forfeitCode)
		}

		avail, frz, bills, ledgers := e.walletCounts(t)
		if bills != 1 || ledgers != 2 {
			t.Fatalf("round %d rows drifted: bills=%d ledgers=%d (want 1/2)", round, bills, ledgers)
		}
		if frz != 0 {
			t.Fatalf("round %d frozen leak=%d", round, frz)
		}
		// Conservation: available must equal fund minus the single charge
		// (either 900 for settle, or 0 for forfeit — both < frozen).
		if avail != fund-900 && avail != fund {
			t.Fatalf("round %d wallet drifted: available=%d (want %d or %d)", round, avail, fund-900, fund)
		}
		if err := e.resetWalletAndRows(t, fund); err != nil {
			t.Fatalf("round %d reset: %v", round, err)
		}
	}
}

// TestFreezeReplayRacingSettleSingleCharge hammers the exact "response lost +
// concurrent close" interleaving: a frozen bill is replayed for freeze while a
// settle races in. Whatever the winner, there must be exactly one bill, one
// freeze ledger, one settle ledger, and a wallet that obeys conservation.
func TestFreezeReplayRacingSettleSingleCharge(t *testing.T) {
	e := wb4rSetup(t)
	const fund = int64(50000)
	price := int64(1000)
	charge := int64(700)
	if err := e.resetWalletAndRows(t, fund); err != nil {
		t.Fatal(err)
	}

	for round := 0; round < interleaveRounds; round++ {
		jobID := fmt.Sprintf("wb4s-race-settle-%d-%d", time.Now().UnixNano(), round)
		if code, body := e.freeze(t, jobID, price, 2, 30, 15, true); code != http.StatusOK {
			t.Fatalf("round %d first freeze status=%d body=%v", round, code, body)
		}

		var wg sync.WaitGroup
		wg.Add(2)
		var replayCode int
		var settleCode int
		go func() {
			defer wg.Done()
			replayCode, _ = e.freeze(t, jobID, price, 2, 30, 15, true)
		}()
		go func() {
			defer wg.Done()
			settleCode, _ = e.settleRaw(jobID, charge)
		}()
		wg.Wait()

		// Replay either sees the running bill (200, original id) or the already
		// settled bill (409 "bill not running") — never a second freeze.
		if replayCode != http.StatusOK && replayCode != http.StatusConflict {
			t.Fatalf("round %d replay status=%d (want 200 or 409)", round, replayCode)
		}
		if settleCode != http.StatusOK {
			t.Fatalf("round %d settle status=%d (want 200)", round, settleCode)
		}

		avail, frz, bills, ledgers := e.walletCounts(t)
		if bills != 1 || ledgers != 2 {
			t.Fatalf("round %d rows drifted: bills=%d ledgers=%d (want 1/2)", round, bills, ledgers)
		}
		wantAvail := fund - charge
		if avail != wantAvail || frz != 0 {
			t.Fatalf("round %d wallet drifted: available=%d frozen=%d (want %d/0)", round, avail, frz, wantAvail)
		}

		// clean up for the next round: forfeit is idempotent (already settled).
		if code, _ := e.forfeitRaw(jobID, 0); code != http.StatusOK && code != http.StatusConflict {
			t.Fatalf("round %d cleanup forfeit status=%d", round, code)
		}
		if err := e.resetWalletAndRows(t, fund); err != nil {
			t.Fatalf("round %d reset: %v", round, err)
		}
	}
}

// TestFreezeReplayRacingForfeitNeverZerosAvailable is the forfeit mirror: replay
// races a forfeit; available must never be zeroed and frozen must release exactly
// once.
func TestFreezeReplayRacingForfeitNeverZerosAvailable(t *testing.T) {
	e := wb4rSetup(t)
	const fund = int64(30000)
	price := int64(1000)
	frozen := FreezeFenFor(price, 2, 30, 15)
	_ = frozen
	if err := e.resetWalletAndRows(t, fund); err != nil {
		t.Fatal(err)
	}

	for round := 0; round < interleaveRounds; round++ {
		jobID := fmt.Sprintf("wb4s-race-forfeit-%d-%d", time.Now().UnixNano(), round)
		if code, body := e.freeze(t, jobID, price, 2, 30, 15, true); code != http.StatusOK {
			t.Fatalf("round %d first freeze status=%d body=%v", round, code, body)
		}

		var wg sync.WaitGroup
		wg.Add(2)
		var replayCode, forfeitCode int
		go func() {
			defer wg.Done()
			replayCode, _ = e.freeze(t, jobID, price, 2, 30, 15, true)
		}()
		go func() {
			defer wg.Done()
			forfeitCode, _ = e.forfeitRaw(jobID, 0)
		}()
		wg.Wait()

		if replayCode != http.StatusOK && replayCode != http.StatusConflict {
			t.Fatalf("round %d replay status=%d", round, replayCode)
		}
		if forfeitCode != http.StatusOK {
			t.Fatalf("round %d forfeit status=%d", round, forfeitCode)
		}

		avail, frz, bills, ledgers := e.walletCounts(t)
		if bills != 1 || ledgers != 2 {
			t.Fatalf("round %d rows drifted: bills=%d ledgers=%d (want 1/2)", round, bills, ledgers)
		}
		// forfeit with actual=0 refunds the whole frozen amount back to available.
		if avail != fund || frz != 0 {
			t.Fatalf("round %d wallet drifted: available=%d frozen=%d (want %d/0)", round, avail, frz, fund)
		}

		if err := e.resetWalletAndRows(t, fund); err != nil {
			t.Fatalf("round %d reset: %v", round, err)
		}
	}
}

// TestConcurrentFirstFreezeInsufficientRollback proves the insert-first arbiter
// leaves NO ghost bill when the user can only afford part of one freeze: every
// concurrent first-time freeze must either win exactly one bill or roll back
// without residue.
func TestConcurrentFirstFreezeInsufficientRollback(t *testing.T) {
	e := wb4rSetup(t)
	const fund = int64(5000)
	price := int64(1000)
	frozen := FreezeFenFor(price, 2, 30, 15) // > 0
	_ = frozen
	if err := e.resetWalletAndRows(t, fund); err != nil {
		t.Fatal(err)
	}

	// Fund enough for exactly ONE freeze; the rest must 402.
	if err := e.poolSetAvailable(t, frozen); err != nil {
		t.Fatal(err)
	}

	const n = 8
	jobID := fmt.Sprintf("wb4s-insuf-conc-%d", time.Now().UnixNano())
	var wg sync.WaitGroup
	codes := make([]int, n)
	ids := make([]string, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			code, body := e.freeze(t, jobID, price, 2, 30, 15, true)
			codes[i] = code
			if id, ok := body["id"].(string); ok {
				ids[i] = id
			}
		}(i)
	}
	wg.Wait()

	distinct := map[string]bool{}
	for i := range codes {
		switch codes[i] {
		case http.StatusOK:
			if ids[i] != "" {
				distinct[ids[i]] = true
			}
		case http.StatusPaymentRequired:
			// insufficient balance — acceptable for a loser that raced to move money
			// after the winner had already drained available.
		default:
			t.Fatalf("concurrent insufficient freeze status=%d (want 200 or 402)", codes[i])
		}
	}
	if len(distinct) != 1 {
		t.Fatalf("distinct bills=%d (want exactly 1)", len(distinct))
	}
	avail, frz, bills, ledgers := e.walletCounts(t)
	if bills != 1 || ledgers != 1 {
		t.Fatalf("ghost rows: bills=%d ledgers=%d (want 1/1)", bills, ledgers)
	}
	if frz != frozen || avail != 0 {
		t.Fatalf("wallet drifted: available=%d frozen=%d (want 0/%d)", avail, frz, frozen)
	}
}

// TestConcurrentFreezeDifferentJobsPartialInsufficient covers cross-job freeze
// concurrency: two DIFFERENT jobs freeze while the wallet can only cover one.
// Exactly one bill/ledger must survive; the other must roll back completely.
func TestConcurrentFreezeDifferentJobsPartialInsufficient(t *testing.T) {
	e := wb4rSetup(t)
	price := int64(1000)
	frozen := FreezeFenFor(price, 2, 30, 15)
	if err := e.resetWalletAndRows(t, frozen); err != nil {
		t.Fatal(err)
	}

	jobA := fmt.Sprintf("wb4s-cross-a-%d", time.Now().UnixNano())
	jobB := fmt.Sprintf("wb4s-cross-b-%d", time.Now().UnixNano())
	var wg sync.WaitGroup
	wg.Add(2)
	var aCode, bCode int
	go func() { defer wg.Done(); aCode, _ = e.freeze(t, jobA, price, 2, 30, 15, true) }()
	go func() { defer wg.Done(); bCode, _ = e.freeze(t, jobB, price, 2, 30, 15, true) }()
	wg.Wait()

	okCount, insuf := 0, 0
	for _, c := range []int{aCode, bCode} {
		switch c {
		case http.StatusOK:
			okCount++
		case http.StatusPaymentRequired:
			insuf++
		default:
			t.Fatalf("cross-job freeze status=%d (want 200 or 402)", c)
		}
	}
	if okCount != 1 || insuf != 1 {
		t.Fatalf("cross-job freeze ok=%d insuf=%d (want 1/1)", okCount, insuf)
	}
	avail, frz, bills, ledgers := e.walletCounts(t)
	if bills != 1 || ledgers != 1 {
		t.Fatalf("ghost rows: bills=%d ledgers=%d (want 1/1)", bills, ledgers)
	}
	if frz != frozen || avail != 0 {
		t.Fatalf("wallet drifted: available=%d frozen=%d (want 0/%d)", avail, frz, frozen)
	}
}

// TestCrossOwnerConcurrentFirstFreeze covers the cross-owner first-freeze race:
// two different owners race to freeze the SAME jobId. Exactly one bill (the
// winner's owner) must exist; the loser must be rejected (409), never re-frozen.
func TestCrossOwnerConcurrentFirstFreeze(t *testing.T) {
	e := wb4rSetup(t)
	jobID := fmt.Sprintf("wb4s-cross-owner-%d", time.Now().UnixNano())

	// Register a second funded user through the same server.
	other := e.registerSecondUser(t, 50000)
	defer e.restoreSession()

	var wg sync.WaitGroup
	wg.Add(2)
	var firstCode, otherCode int
	go func() {
		defer wg.Done()
		firstCode, _ = e.freeze(t, jobID, 1000, 2, 30, 15, true)
	}()
	// The second goroutine uses the second user's session via the `other` env.
	go func() {
		defer wg.Done()
		otherCode, _ = other.freeze(t, jobID, 1000, 2, 30, 15, true)
	}()
	wg.Wait()

	// Exactly one winner (200); the loser must be a 409 cross-owner mismatch.
	codes := []int{firstCode, otherCode}
	oks, conflicts := 0, 0
	for _, c := range codes {
		switch c {
		case http.StatusOK:
			oks++
		case http.StatusConflict:
			conflicts++
		default:
			t.Fatalf("cross-owner first freeze status=%d (want 200 or 409)", c)
		}
	}
	if oks != 1 || conflicts != 1 {
		t.Fatalf("cross-owner first freeze ok=%d conflict=%d (want 1/1)", oks, conflicts)
	}
	// The bill belongs to the winner; the loser's wallet is untouched.
	var billOwner string
	if err := e.pool.QueryRow(context.Background(), `SELECT user_id FROM task_bills WHERE job_id=$1`, jobID).Scan(&billOwner); err != nil {
		t.Fatal(err)
	}
	if billOwner != e.userID && billOwner != other.userID {
		t.Fatalf("bill owner=%q is neither caller", billOwner)
	}
	var loserID string
	if billOwner == e.userID {
		loserID = other.userID
	} else {
		loserID = e.userID
	}
	var loserAvail, loserFrozen int64
	if err := e.pool.QueryRow(context.Background(), `SELECT available, frozen FROM user_wallets WHERE user_id=$1`, loserID).Scan(&loserAvail, &loserFrozen); err != nil {
		t.Fatal(err)
	}
	if loserFrozen != 0 || loserAvail != 50000 {
		t.Fatalf("loser wallet drifted: available=%d frozen=%d (want 50000/0)", loserAvail, loserFrozen)
	}
	var bills int
	if err := e.pool.QueryRow(context.Background(), `SELECT count(*) FROM task_bills WHERE job_id=$1`, jobID).Scan(&bills); err != nil {
		t.Fatal(err)
	}
	if bills != 1 {
		t.Fatalf("bills for job=%d (want 1)", bills)
	}
}

// TestResponseLostSettleAndForfeitIdempotent proves a settle/forfeit whose
// response was lost can be replayed without a second wallet/ledger movement.
func TestResponseLostSettleAndForfeitIdempotent(t *testing.T) {
	e := wb4rSetup(t)
	const fund = int64(50000)
	price := int64(1000)
	frozen := FreezeFenFor(price, 2, 30, 15)
	_ = frozen

	job := fmt.Sprintf("wb4s-idem-settle-%d", time.Now().UnixNano())
	if code, _ := e.freeze(t, job, price, 2, 30, 15, true); code != http.StatusOK {
		t.Fatalf("freeze status=%d", code)
	}
	s1, b1 := e.settleRaw(job, 600)
	if s1 != http.StatusOK {
		t.Fatalf("first settle status=%d", s1)
	}
	id1, _ := b1["id"].(string)
	s2, b2 := e.settleRaw(job, 600)
	if s2 != http.StatusOK {
		t.Fatalf("replay settle status=%d", s2)
	}
	id2, _ := b2["id"].(string)
	if id1 != id2 {
		t.Fatalf("settle replay minted a new bill: %q vs %q", id1, id2)
	}
	avail, frz, bills, ledgers := e.walletCounts(t)
	if bills != 1 || ledgers != 2 {
		t.Fatalf("rows drifted after settle replay: bills=%d ledgers=%d (want 1/2)", bills, ledgers)
	}
	if avail != fund-600 || frz != 0 {
		t.Fatalf("wallet drifted after settle replay: %d/%d (want %d/0)", avail, frz, fund-600)
	}

	// Forfeit replay (already settled) is idempotent too.
	f1, _ := e.forfeitRaw(job, 0)
	if f1 != http.StatusOK && f1 != http.StatusConflict {
		t.Fatalf("forfeit-after-settle status=%d (want 200 or 409)", f1)
	}
	avail2, frz2, bills2, ledgers2 := e.walletCounts(t)
	if bills2 != 1 || ledgers2 != 2 || avail2 != avail || frz2 != frz {
		t.Fatalf("forfeit-after-settle moved money: %d/%d bills=%d ledgers=%d", avail2, frz2, bills2, ledgers2)
	}
}

// TestFreezeAmountPlanConfirmNoGhostBill locks the WB4R-vs-ConfirmPlan split in
// place: FreezeAmount is wallet-first (plan_confirms row lock serializes its
// caller), so an insufficient-balance freeze must leave ZERO bill rows behind.
// It must NOT be converted to insert-first; this test is the regression guard.
func TestFreezeAmountPlanConfirmNoGhostBill(t *testing.T) {
	e := wb4rSetup(t)
	const fund = int64(50)
	if err := e.resetWalletAndRows(t, fund); err != nil {
		t.Fatal(err)
	}

	ctx := context.Background()
	tx, err := funding.Begin(ctx, e.pool, e.userID)
	if err != nil {
		t.Fatal(err)
	}
	_, err = FreezeAmount(ctx, tx, e.userID, "wb4s-planconfirm-ghost", 130)
	var bal *BalanceError
	if err == nil || !asBalanceError(err, &bal) {
		t.Fatalf("FreezeAmount want BalanceError, got %v", err)
	}
	_ = tx.Rollback(ctx)

	// Wallet unchanged, no bill, no ledger.
	avail, frz, bills, ledgers := e.walletCounts(t)
	if avail != fund || frz != 0 || bills != 0 || ledgers != 0 {
		t.Fatalf("FreezeAmount ghost: available=%d frozen=%d bills=%d ledgers=%d (want %d/0/0/0)",
			avail, frz, bills, ledgers, fund)
	}

	// And after a top-up, the same call succeeds exactly once and leaves one bill.
	if err := e.poolSetAvailable(t, 100000); err != nil {
		t.Fatal(err)
	}
	tx2, err := funding.Begin(ctx, e.pool, e.userID)
	if err != nil {
		t.Fatal(err)
	}
	bill, err := FreezeAmount(ctx, tx2, e.userID, "wb4s-planconfirm-ghost", 130)
	if err != nil {
		_ = tx2.Rollback(ctx)
		t.Fatalf("FreezeAmount after top-up: %v", err)
	}
	if err := tx2.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if bill == nil || bill.ID == "" || bill.Status != "running" {
		t.Fatalf("bill=%+v", bill)
	}
	_, _, bills, ledgers = e.walletCounts(t)
	if bills != 1 || ledgers != 1 {
		t.Fatalf("FreezeAmount after top-up rows: bills=%d ledgers=%d (want 1/1)", bills, ledgers)
	}
}

func asBalanceError(err error, target **BalanceError) bool {
	be, ok := err.(*BalanceError)
	if ok {
		*target = be
		return true
	}
	return false
}

// registerSecondUser creates a second funded user and returns a wb4rEnv clone
// bound to that user's session, without disturbing the primary env.
func (e *wb4rEnv) registerSecondUser(t *testing.T, available int64) *wb4rEnv {
	t.Helper()
	phone := fmt.Sprintf("1390002%04d", time.Now().UnixNano()%10000)
	body := fmt.Sprintf(`{"phone":%q,"password":"wb4r-secret","nickname":"other"}`, phone)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/auth/register", strings.NewReader(body))
	req.Header.Set(auth.ServiceTokenHeader, wb4rToken)
	e.server.Config.Handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("second signup status=%d body=%s", rec.Code, rec.Body.String())
	}
	var session string
	for _, c := range rec.Result().Cookies() {
		if c.Name == auth.CookieName && c.Value != "" {
			session = c.Name + "=" + c.Value
		}
	}
	if session == "" {
		t.Fatal("no session for second user")
	}
	var userID string
	if err := e.pool.QueryRow(context.Background(), `SELECT id FROM users WHERE phone=$1`, phone).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.pool.Exec(context.Background(), `UPDATE user_wallets SET available=$2, frozen=0 WHERE user_id=$1`, userID, available); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { wb4rRemoveUser(t, e.pool, userID) })
	return &wb4rEnv{pool: e.pool, server: e.server, userID: userID, session: session}
}

func (e *wb4rEnv) restoreSession() {}

func (e *wb4rEnv) poolSetAvailable(t *testing.T, available int64) error {
	t.Helper()
	_, err := e.pool.Exec(context.Background(), `UPDATE user_wallets SET available=$2, frozen=0, updated_at=now() WHERE user_id=$1`, e.userID, available)
	return err
}

// resetWalletAndRows returns the primary user to `fund` available with zero
// frozen/bills/ledgers so each interleave round starts from a clean slate.
func (e *wb4rEnv) resetWalletAndRows(t *testing.T, fund int64) error {
	t.Helper()
	ctx := context.Background()
	for _, statement := range []string{
		`DELETE FROM wallet_ledger WHERE user_id=$1`,
		`DELETE FROM task_bills WHERE user_id=$1`,
	} {
		if _, err := e.pool.Exec(ctx, statement, e.userID); err != nil {
			return err
		}
	}
	_, err := e.pool.Exec(ctx, `UPDATE user_wallets SET available=$2, frozen=0, updated_at=now() WHERE user_id=$1`, e.userID, fund)
	return err
}
