package billing

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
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
		t.Skip("WB4R_TEST_DATABASE_URL not set — configure a dedicated loopback bioagent_wb4r_ test database for real-transaction evidence")
	}
	if err := validateWB4RDatabaseURL(url); err != nil {
		t.Fatalf("invalid WB4R_TEST_DATABASE_URL: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	pool, err := db.Connect(ctx, url)
	if err != nil {
		t.Fatalf("configured WB4R test database could not be reached (check the isolated test server)")
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Fatalf("configured WB4R test database ping failed (check the isolated test server)")
	}
	t.Cleanup(pool.Close)
	return pool
}

func validateWB4RDatabaseURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "postgres" && u.Scheme != "postgresql") || u.Opaque != "" {
		return fmt.Errorf("must be a postgres:// URL")
	}
	host := u.Hostname()
	if host == "" {
		return fmt.Errorf("host is required")
	}
	loopback := strings.EqualFold(host, "localhost")
	if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
		loopback = true
	}
	if !loopback {
		return fmt.Errorf("host must be localhost or a loopback IP")
	}
	query := u.Query()
	for key := range query {
		switch strings.ToLower(key) {
		case "host", "hostaddr", "service", "servicefile", "dbname":
			return fmt.Errorf("connection URL may not override the validated host or database")
		}
	}
	database := strings.TrimPrefix(u.Path, "/")
	if database == "" || !strings.HasPrefix(database, "bioagent_wb4r_") || strings.ContainsAny(database, `/\\`) {
		return fmt.Errorf("database name must use the bioagent_wb4r_ test prefix")
	}
	return nil
}

func wb4rMigrate(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("migrate isolated WB4R test database: %v", err)
	}
}

func TestWB4RValidateDatabaseURL(t *testing.T) {
	valid := []string{
		"postgres://localhost:5432/bioagent_wb4r_local?sslmode=disable",
		"postgres://user:pass@127.0.0.1:5432/bioagent_wb4r_local?sslmode=disable",
		"postgresql://[::1]:5432/bioagent_wb4r_local",
	}
	for _, raw := range valid {
		if err := validateWB4RDatabaseURL(raw); err != nil {
			t.Errorf("expected URL to pass validation: %s (%v)", raw, err)
		}
	}
	invalid := []string{
		"postgres://127.0.0.1:pw@db.remote.example:5432/bioagent_wb4r_remote",
		"postgres://user@remote.example:5432/bioagent_wb4r_remote?target=localhost",
		"postgres://localhost:5432/bioagent_wb4r_local?host=remote.example",
		"postgres://localhost:5432/bioagent_wb4r_local?dbname=production",
		"postgres://localhost:5432/production",
		"postgres://127.0.0.1:5432/bioagent_wb4r_local/other",
		"host=127.0.0.1 dbname=bioagent_wb4r_local",
	}
	for _, raw := range invalid {
		if err := validateWB4RDatabaseURL(raw); err == nil {
			t.Errorf("expected URL to fail validation: %s", raw)
		}
	}
}

func TestFreezeRequestNoteBindsAllEstimateFields(t *testing.T) {
	first := EstimateInput{PipelinePriceFen: 1000, CPUs: 2, TimeSec: 30, TokenEstimateFen: 15}
	second := EstimateInput{PipelinePriceFen: 1000, CPUs: 1, TimeSec: 30, TokenEstimateFen: 15}
	if FrozenFen(first) != FrozenFen(second) {
		t.Fatalf("expected the fixture requests to have the same frozen amount")
	}
	firstNote, err := freezeRequestNote(first)
	if err != nil {
		t.Fatal(err)
	}
	secondNote, err := freezeRequestNote(second)
	if err != nil {
		t.Fatal(err)
	}
	if firstNote == secondNote {
		t.Fatalf("different estimate requests produced the same request identity")
	}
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
	server := httptest.NewServer(auth.Middleware(pool)(mux))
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
	t.Cleanup(func() { wb4rRemoveUser(t, pool, userID) })
	// Fund the wallet for freeze scenarios.
	if _, err := pool.Exec(context.Background(), `UPDATE user_wallets SET available=$2 WHERE user_id=$1`, userID, int64(50000)); err != nil {
		t.Fatalf("fund wallet: %v", err)
	}
	if err := pool.QueryRow(context.Background(), `SELECT 'funded' FROM user_wallets WHERE user_id=$1 AND available=50000`, userID).Scan(&walletAvailable); err != nil {
		t.Fatalf("wallet seed missing: %v", err)
	}
	return &wb4rEnv{pool: pool, server: server, userID: userID, session: session}
}

func wb4rRemoveUser(t *testing.T, pool *pgxpool.Pool, userID string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for _, statement := range []string{
		`DELETE FROM wallet_ledger WHERE user_id=$1`,
		`DELETE FROM task_bills WHERE user_id=$1`,
		`DELETE FROM sessions WHERE user_id=$1`,
		`DELETE FROM user_wallets WHERE user_id=$1`,
		`DELETE FROM users WHERE id=$1`,
	} {
		if _, err := pool.Exec(ctx, statement, userID); err != nil {
			t.Errorf("cleanup WB4R test user: %v", err)
			return
		}
	}
}

func (e *wb4rEnv) freeze(t *testing.T, jobID string, pipelinePriceFen, cpus, timeSec, tokenFen int64, withSession bool) (int, map[string]any) {
	t.Helper()
	payload := fmt.Sprintf(`{"jobId":%q,"pipelinePriceFen":%d,"cpus":%d,"timeSec":%d,"tokenEstimateFen":%d}`,
		jobID, pipelinePriceFen, cpus, timeSec, tokenFen)
	req, err := http.NewRequest(http.MethodPost, e.server.URL+"/v1/wallet/freeze", bytes.NewReader([]byte(payload)))
	if err != nil { t.Fatal(err) }
	req.Header.Set("Content-Type", "application/json")
	if withSession {
		req.Header.Set("Cookie", e.session)
	}
	response, err := e.server.Client().Do(req)
	if err != nil { t.Fatal(err) }
	defer response.Body.Close()
	var out map[string]any
	if err := json.NewDecoder(response.Body).Decode(&out); err != nil { t.Fatal(err) }
	return response.StatusCode, out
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

func wb4rAssertFrozenExact(t *testing.T, e *wb4rEnv, avail, frz int64, bills, ledgers int) {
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

func TestFreezeReplayRejectsDifferentRequestWithSameAmount(t *testing.T) {
	e := wb4rSetup(t)
	jobID := fmt.Sprintf("wb4r-same-amount-%d", time.Now().UnixNano())

	code, _ := e.freeze(t, jobID, 1000, 2, 30, 15, true)
	if code != http.StatusOK {
		t.Fatalf("first freeze status=%d", code)
	}
	if got := FreezeFenFor(1000, 1, 30, 15); got != FreezeFenFor(1000, 2, 30, 15) {
		t.Fatalf("test inputs do not collide on frozen amount: cpu=1 %d, cpu=2 %d", got, FreezeFenFor(1000, 2, 30, 15))
	}
	code, body := e.freeze(t, jobID, 1000, 1, 30, 15, true)
	if code != http.StatusConflict {
		t.Fatalf("same-amount request replay status=%d body=%v (want 409)", code, body)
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
	var otherUserID string
	if err := e.pool.QueryRow(context.Background(), `SELECT id FROM users WHERE phone=$1`, otherPhone).Scan(&otherUserID); err != nil {
		t.Fatalf("lookup second user: %v", err)
	}
	t.Cleanup(func() { wb4rRemoveUser(t, e.pool, otherUserID) })
	saved := e.session
	e.session = otherSession
	code, replayBody := e.freeze(t, jobID, 1000, 2, 30, 15, true)
	e.session = saved
	if code != http.StatusConflict {
		t.Fatalf("cross-owner replay status=%d body=%v (want 409)", code, replayBody)
	}
	if msg, _ := replayBody["error"].(string); !strings.Contains(msg, "replay mismatch") {
		t.Fatalf("error body %v lacks the replay-mismatch marker", replayBody)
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
	if msg, _ := body["error"].(string); msg != "bill not running" {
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
	_, f, b, l := e.walletCounts(t)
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
