package billing

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/auth"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/db"
)

// WB4R — freeze replay tests against a REAL isolated PostgreSQL through the
// REAL HTTP handler. These are the transaction-evidence tests: they migrate a
// dedicated throwaway database, register the real Handler, create a real user
// session, and assert exact wallet/ledger/bill row counts around every
// scenario. They skip (with a precise reason) when no isolated test database
// is reachable — SQL mocks are not transaction evidence, and production
// connection strings are forbidden here.
//
// Full-run requirement:
//   WB4R_TEST_DATABASE_URL=postgres://user:pass@127.0.0.1:5432/<fresh-db>?sslmode=disable
// (loopback only; the database must be a dedicated throwaway)

func wb4rPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("WB4R_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("WB4R_TEST_DATABASE_URL not set — real-transaction evidence requires a dedicated isolated PostgreSQL (blocked here: no Go toolchain for a local instance, Docker daemon not running; see package receipt)")
	}
	if !strings.Contains(url, "127.0.0.1") && !strings.Contains(url, "localhost") {
		t.Fatalf("WB4R_TEST_DATABASE_URL must be loopback-only")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	pool, err := db.Connect(ctx, url)
	if err != nil {
		t.Skipf("isolated postgres unreachable: %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Skipf("isolated postgres ping failed: %v", err)
	}
	t.Cleanup(pool.Close)
	return pool
}

const wb4rToken = "wb4r-service-token"

type wb4rEnv struct {
	pool    *pgxpool.Pool
	server  *httptest.Server
	userID  string
	session string // CookieName=value for the user session
}

// wb4rSetup migrates the schema, seeds one user with a funded wallet, and
// exposes the REAL billing handler (user session + service auth) over HTTP.
func wb4rSetup(t *testing.T) *wb4rEnv {
	pool := wb4rPool(t)
	wb4rMigrate(t, pool)
	t.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", wb4rToken)

	h := &Handler{Pool: pool}
	authH := &auth.Handler{Pool: pool}
	mux := http.NewServeMux()
	authH.Register(mux)
	h.Register(mux)
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)

	// Real signup → real session cookie (auth.RequireUser path).
	phone := fmt.Sprintf("1390000%04d", time.Now().UnixNano()%10000)
	body := fmt.Sprintf(`{"phone":%q,"password":"wb4r-secret","nickname":"wb4r"}`, phone)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/auth/register", strings.NewReader(body))
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("signup status=%d body=%s", rec.Code, rec.Body.String())
	}
	cookies := rec.Result().Cookies()
	var session string
	for _, c := range cookies {
		if c.Name == auth.CookieName && c.Value != "" {
			session = c.Name + "=" + c.Value
		}
	}
	if session == "" {
		t.Fatalf("no session cookie in signup response")
	}
	var userID, walletAvailable string
	if err := pool.QueryRow(context.Background(), `SELECT id FROM users WHERE phone=$1`, phone).Scan(&userID); err != nil {
		t.Fatalf("lookup user: %v", err)
	}
	// Fund the wallet for freeze scenarios.
	if _, err := pool.Exec(context.Background(), `UPDATE user_wallets SET available=$2 WHERE user_id=$1`, userID, int64(50000)); err != nil {
		t.Fatalf("fund wallet: %v", err)
	}
	if err := pool.QueryRow(context.Background(), `SELECT 'funded' FROM user_wallets WHERE user_id=$1 AND available=50000`, userID).Scan(&walletAvailable); err != nil {
		t.Fatalf("wallet seed missing: %v", err)
	}
	return &wb4rEnv{pool: pool, server: server, userID: userID, session: session}
}

func (e *wb4rEnv) freeze(t *testing.T, jobID string, pipelinePriceFen, cpus, timeSec, tokenFen int64, withSession bool) (int, map[string]any) {
	t.Helper()
	payload := fmt.Sprintf(`{"jobId":%q,"pipelinePriceFen":%d,"cpus":%d,"timeSec":%d,"tokenEstimateFen":%d}`,
		jobID, pipelinePriceFen, cpus, timeSec, tokenFen)
	req := httptest.NewRequest(http.MethodPost, e.server.URL+"/v1/wallet/freeze", bytes.NewReader([]byte(payload)))
	req.Header.Set("Content-Type", "application/json")
	if withSession {
		req.Header.Set("Cookie", e.session)
	}
	rec := httptest.NewRecorder()
	e.server.Config.Handler.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func (e *wb4rEnv) walletCounts(t *testing.T) (available, frozen int64, bills, ledgers int) {
	t.Helper()
	ctx := context.Background()
	if err := e.pool.QueryRow(ctx, `SELECT available, frozen FROM user_wallets WHERE user_id=$1`, e.userID).Scan(&available, &frozen); err != nil {
		t.Fatalf("wallet: %v", err)
	}
	if err := e.pool.QueryRow(ctx, `SELECT count(*) FROM task_bills WHERE user_id=$1`, e.userID).Scan(&bills); err != nil {
		t.Fatalf("bills: %v", err)
	}
	if err := e.pool.QueryRow(ctx, `SELECT count(*) FROM wallet_ledger WHERE user_id=$1`, e.userID).Scan(&ledgers); err != nil {
		t.Fatalf("ledgers: %v", err)
	}
	return
}

func wb4rAssertFrozenExact(t *testing.T, e *wb4rEnv, avail, frz, bills, ledgers int64) {
	t.Helper()
	a, f, b, l := e.walletCounts(t)
	if a != avail || f != frz {
		t.Fatalf("wallet drifted: available=%d frozen=%d (want %d/%d)", a, f, avail, frz)
	}
	if b != bills || l != ledgers {
		t.Fatalf("row counts drifted: bills=%d ledgers=%d (want %d/%d)", b, l, bills, ledgers)
	}
}

func TestFreezeReplayResponseLostRetryReturnsOriginalBill(t *testing.T) {
	e := wb4rSetup(t)
	jobID := fmt.Sprintf("wb4r-replay-%d", time.Now().UnixNano())

	// First freeze: succeeds (200) — the client then loses the response.
	code, body := e.freeze(t, jobID, 1000, 2, 30, 15, true)
	if code != http.StatusOK {
		t.Fatalf("first freeze status=%d body=%v", code, body)
	}
	originalID, _ := body["id"].(string)
	if originalID == "" {
		t.Fatalf("first freeze returned no bill id: %v", body)
	}
	wb4rAssertFrozenExact(t, e, int64(50000-FreezeFenFor(1000, 2, 30, 15)), FreezeFenFor(1000, 2, 30, 15), 1, 1)

	// Retry with the SAME jobId: must return the ORIGINAL bill with no second
	// wallet/ledger movement — the response-lost scenario.
	code, body = e.freeze(t, jobID, 1000, 2, 30, 15, true)
	if code != http.StatusOK {
		t.Fatalf("replay status=%d body=%v", code, body)
	}
	replayedID, _ := body["id"].(string)
	if replayedID != originalID {
		t.Fatalf("replay returned bill %v, want original %s", replayedID, originalID)
	}
	wb4rAssertFrozenExact(t, e, int64(50000-FreezeFenFor(1000, 2, 30, 15)), FreezeFenFor(1000, 2, 30, 15), 1, 1)
}

func TestFreezeReplayRejectsDifferentAmount(t *testing.T) {
	e := wb4rSetup(t)
	jobID := fmt.Sprintf("wb4r-amt-%d", time.Now().UnixNano())

	code, _ := e.freeze(t, jobID, 1000, 2, 30, 15, true)
	if code != http.StatusOK {
		t.Fatalf("first freeze status=%d", code)
	}
	// Same job, different immutable parameters → different frozen amount → 409.
	code, body := e.freeze(t, jobID, 5000, 2, 30, 15, true)
	if code != http.StatusConflict {
		t.Fatalf("amount-mismatch replay status=%d body=%v (want 409)", code, body)
	}
	if msg, _ := body["error"].(string); !strings.Contains(msg, "replay mismatch") {
		t.Fatalf("error body %v lacks the replay-mismatch marker", body)
	}
}

func TestFreezeReplayRejectsCrossOwner(t *testing.T) {
	e := wb4rSetup(t)
	jobID := fmt.Sprintf("wb4r-owner-%d", time.Now().UnixNano())

	code, _ := e.freeze(t, jobID, 1000, 2, 30, 15, true)
	if code != http.StatusOK {
		t.Fatalf("first freeze status=%d", code)
	}
	// A DIFFERENT user replaying the same jobId: register a second user through
	// the same server (auth handler is mounted there) and use its session.
	otherPhone := fmt.Sprintf("1390001%04d", time.Now().UnixNano()%10000)
	body := fmt.Sprintf(`{"phone":%q,"password":"wb4r-secret","nickname":"other"}`, otherPhone)
	rec2 := httptest.NewRecorder()
	req2 := httptest.NewRequest(http.MethodPost, "/v1/auth/register", strings.NewReader(body))
	e.server.Config.Handler.ServeHTTP(rec2, req2)
	cookies := rec2.Result().Cookies()
	var otherSession string
	for _, c := range cookies {
		if c.Name == auth.CookieName && c.Value != "" {
			otherSession = c.Name + "=" + c.Value
		}
	}
	if otherSession == "" {
		t.Fatalf("no session for the second user")
	}
	saved := e.session
	e.session = otherSession
	code, body = e.freeze(t, jobID, 1000, 2, 30, 15, true)
	e.session = saved
	if code != http.StatusConflict {
		t.Fatalf("cross-owner replay status=%d body=%v (want 409)", code, body)
	}
	if msg, _ := body["error"].(string); !strings.Contains(msg, "replay mismatch") {
		t.Fatalf("error body %v lacks the replay-mismatch marker", body)
	}
}

func TestFreezeReplayClosedBillNeverReFreezes(t *testing.T) {
	e := wb4rSetup(t)
	jobID := fmt.Sprintf("wb4r-closed-%d", time.Now().UnixNano())

	code, _ := e.freeze(t, jobID, 1000, 2, 30, 15, true)
	if code != http.StatusOK {
		t.Fatalf("first freeze status=%d", code)
	}
	// Settle the bill via the internal service path.
	payload := fmt.Sprintf(`{"jobId":%q,"actualFen":0}`, jobID)
	req := httptest.NewRequest(http.MethodPost, e.server.URL+"/v1/internal/wallet/settle", strings.NewReader(payload))
	req.Header.Set("X-Biogenius-Service-Token", wb4rToken)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	e.server.Config.Handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("settle status=%d body=%s", rec.Code, rec.Body.String())
	}
	// Replay after close: explicit rejection, never a new freeze.
	code, body := e.freeze(t, jobID, 1000, 2, 30, 15, true)
	if code != http.StatusConflict {
		t.Fatalf("closed-bill replay status=%d body=%v (want 409)", code, body)
	}
	if msg, _ := body["error"].(string); !strings.Contains(msg, "not in running status") {
		t.Fatalf("error body %v lacks the not-running marker", body)
	}
}

func TestFreezeConcurrentSameRequestSingleBill(t *testing.T) {
	e := wb4rSetup(t)
	jobID := fmt.Sprintf("wb4r-conc-%d", time.Now().UnixNano())

	const n = 6
	var wg sync.WaitGroup
	codes := make([]int, n)
	billIDs := make([]string, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			code, body := e.freeze(t, jobID, 1000, 2, 30, 15, true)
			codes[i] = code
			if id, ok := body["id"].(string); ok {
				billIDs[i] = id
			}
		}(i)
	}
	wg.Wait()
	distinct := map[string]bool{}
	oks := 0
	for i := range codes {
		if codes[i] == http.StatusOK {
			oks++
			if billIDs[i] != "" {
				distinct[billIDs[i]] = true
			}
		}
	}
	if oks == 0 {
		t.Fatalf("all concurrent freezes failed")
	}
	if len(distinct) != 1 {
		t.Fatalf("concurrent freezes produced %d distinct bills: %v", len(distinct), billIDs)
	}
	a, f, b, l := e.walletCounts(t)
	wantFrozen := FreezeFenFor(1000, 2, 30, 15)
	if f != wantFrozen {
		t.Fatalf("frozen=%d, want exactly one freeze worth %d", f, wantFrozen)
	}
	if b != 1 || l != 1 {
		t.Fatalf("bills=%d ledgers=%d, want exactly 1/1", b, l)
	}
}

func TestFreezeRollbackLeavesNoTrace(t *testing.T) {
	e := wb4rSetup(t)
	// A job freeze whose wallet update cannot succeed (amount too large) must
	// leave NO bill row behind (the insert happens after the guard).
	jobID := fmt.Sprintf("wb4r-rollback-%d", time.Now().UnixNano())
	code, _ := e.freeze(t, jobID, 10_000_000, 64, 3600, 15, true)
	if code != http.StatusPaymentRequired {
		t.Fatalf("over-budget freeze status=%d (want 402)", code)
	}
	wb4rAssertFrozenExact(t, e, 50000, 0, 0, 0)
}

func TestFreezeRequiresRealSession(t *testing.T) {
	e := wb4rSetup(t)
	jobID := fmt.Sprintf("wb4r-auth-%d", time.Now().UnixNano())
	// No session cookie at all.
	code, _ := e.freeze(t, jobID, 1000, 2, 30, 15, false)
	if code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated freeze status=%d (want 401)", code)
	}
	// Arbitrary cookie (not a real session row) — rejected, not accepted.
	req := httptest.NewRequest(http.MethodPost, e.server.URL+"/v1/wallet/freeze",
		strings.NewReader(fmt.Sprintf(`{"jobId":%q,"pipelinePriceFen":1000,"cpus":2,"timeSec":30}`, jobID)))
	req.Header.Set("Cookie", auth.CookieName+"=totally-fabricated-token")
	rec := httptest.NewRecorder()
	e.server.Config.Handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("fabricated-cookie freeze status=%d (want 401)", rec.Code)
	}
}

// FreezeFenFor exposes the frozen-amount math for assertions (pure function).
func FreezeFenFor(pipelinePriceFen int64, cpus, timeSec, tokenFen int64) int64 {
	return FrozenFen(EstimateInput{
		PipelinePriceFen: pipelinePriceFen,
		CPUs:             float64(cpus),
		TimeSec:          float64(timeSec),
		TokenEstimateFen: tokenFen,
	})
}
