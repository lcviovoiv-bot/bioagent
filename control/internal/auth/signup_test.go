package auth

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/db"
)

func testPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("BIOGENIUS_GO_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("BIOGENIUS_GO_TEST_DATABASE_URL is not configured")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	pool, err := db.Connect(ctx, url)
	if err != nil {
		t.Fatalf("postgres unreachable: %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		t.Fatalf("postgres ping failed: %v", err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		pool.Close()
		t.Fatalf("migrate: %v", err)
	}
	t.Cleanup(func() { pool.Close() })
	return pool
}

func TestSignupGrantsWalletAndRejectsDuplicate(t *testing.T) {
	pool := testPool(t)
	t.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", "auth-test-service")
	h := &Handler{Pool: pool}
	mux := http.NewServeMux()
	h.Register(mux)
	phone := "13900006621"

	t.Cleanup(func() {
		ctx := context.Background()
		var id string
		_ = pool.QueryRow(ctx, `SELECT id FROM users WHERE phone=$1`, phone).Scan(&id)
		if id == "" {
			return
		}
		_, _ = pool.Exec(ctx, `DELETE FROM sessions WHERE user_id=$1`, id)
		_, _ = pool.Exec(ctx, `DELETE FROM user_wallets WHERE user_id=$1`, id)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id=$1`, id)
	})

	body := `{"phone":"139-0000-6621","password":"secret1","nickname":" 测试员 "}`
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/auth/register", strings.NewReader(body))
	req.Header.Set(ServiceTokenHeader, "auth-test-service")
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	var out struct {
		User struct {
			ID          string `json:"id"`
			Phone       string `json:"phone"`
			DisplayName string `json:"displayName"`
		} `json:"user"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if out.User.Phone != phone || out.User.DisplayName != "测试员" || out.User.ID == "" {
		t.Fatalf("user %+v", out.User)
	}
	cookie := rec.Result().Cookies()
	if len(cookie) != 1 || cookie[0].Name != CookieName || cookie[0].Value == "" {
		t.Fatalf("cookie %+v", cookie)
	}
	var available int64
	var ledgers int
	if err := pool.QueryRow(context.Background(), `SELECT available FROM user_wallets WHERE user_id=$1`, out.User.ID).Scan(&available); err != nil {
		t.Fatal(err)
	}
	if available != signupGrantFen {
		t.Fatalf("available=%d", available)
	}
	if err := pool.QueryRow(context.Background(), `SELECT count(*) FROM wallet_ledger WHERE user_id=$1`, out.User.ID).Scan(&ledgers); err != nil {
		t.Fatal(err)
	}
	if ledgers != 0 {
		t.Fatalf("signup wrote ledger rows=%d", ledgers)
	}

	id, hash, err := FindUserByPhone(context.Background(), pool, phone)
	if err != nil || id != out.User.ID || !CheckPassword(hash, "secret1") {
		t.Fatalf("login material id=%s err=%v", id, err)
	}

	dup := httptest.NewRecorder()
	dupReq := httptest.NewRequest(http.MethodPost, "/v1/auth/register", strings.NewReader(`{"phone":"13900006621","password":"secret1"}`))
	dupReq.Header.Set(ServiceTokenHeader, "auth-test-service")
	mux.ServeHTTP(dup, dupReq)
	if dup.Code != http.StatusConflict {
		t.Fatalf("dup status=%d body=%s", dup.Code, dup.Body.String())
	}

	bad := httptest.NewRecorder()
	badReq := httptest.NewRequest(http.MethodPost, "/v1/auth/register", strings.NewReader(`{"phone":"123","password":"x"}`))
	badReq.Header.Set(ServiceTokenHeader, "auth-test-service")
	mux.ServeHTTP(bad, badReq)
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("bad status=%d", bad.Code)
	}
}
