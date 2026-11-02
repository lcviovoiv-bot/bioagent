package auth

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/db"
)

// Every test owns a fresh schema in the explicitly supplied throwaway database.
func demoPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("BIOGENIUS_GO_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("BIOGENIUS_GO_TEST_DATABASE_URL is not configured")
	}
	ctx := context.Background()
	admin, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)
	schema := fmt.Sprintf("demo_guard_%d", time.Now().UnixNano())
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := admin.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error(err)
		}
	})
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	for _, key := range []string{"BIOAGENT_ENV", "BIOAGENT_ENABLE_DEMO", "NODE_ENV", "APP_ENV", "BIOGENIUS_ENV"} {
		t.Setenv(key, "")
	}
	return pool
}

func TestDemoMigrationAndExplicitSeed(t *testing.T) {
	pool := demoPool(t)
	ctx := context.Background()
	for i := 0; i < 2; i++ {
		if err := db.Migrate(ctx, pool); err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM users`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("migration created users: %d %v", count, err)
	}
	if err := db.SeedDemo(ctx, pool); err == nil {
		t.Fatal("default seed accepted")
	}
	t.Setenv("BIOAGENT_ENV", "development")
	t.Setenv("BIOAGENT_ENABLE_DEMO", "1")
	var wg sync.WaitGroup
	errs := make(chan error, 4)
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); errs <- db.SeedDemo(ctx, pool) }()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	if _, err := pool.Exec(ctx, `UPDATE user_wallets SET available=123; UPDATE users SET password_hash='preserve-me'; DELETE FROM schema_migrations WHERE version='20260922_p7_demo_align'`); err != nil {
		t.Fatal(err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	if err := db.SeedDemo(ctx, pool); err != nil {
		t.Fatal(err)
	}
	var balance int64
	var hash string
	if err := pool.QueryRow(ctx, `SELECT u.password_hash,w.available FROM users u JOIN user_wallets w ON w.user_id=u.id WHERE u.phone=$1`, db.DemoPhone).Scan(&hash, &balance); err != nil {
		t.Fatal(err)
	}
	if hash != "preserve-me" || balance != 123 {
		t.Fatalf("existing account reset: %q %d", hash, balance)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM users`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("duplicate seed: %d %v", count, err)
	}
}

func TestDemoRestoredSessionsAndReservedRegistration(t *testing.T) {
	t.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", "auth-test-service")
	pool := demoPool(t)
	ctx := context.Background()
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	hash, err := HashPassword("demo1234")
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	(&Handler{Pool: pool}).Register(mux)
	handler := Middleware(pool)(mux)
	for _, phone := range []string{"13800138000", "13800000000"} {
		if _, err := pool.Exec(ctx, `INSERT INTO users(id,phone,password_hash,display_name) VALUES ($1,$1,$2,'restored')`, phone, hash); err != nil {
			t.Fatal(err)
		}
		token, _, err := CreateSession(ctx, pool, phone)
		if err != nil {
			t.Fatal(err)
		}
		for _, mode := range []string{"", "production", "development"} {
			t.Setenv("BIOAGENT_ENV", mode)
			t.Setenv("BIOAGENT_ENABLE_DEMO", "1")
			req := httptest.NewRequest("POST", "/v1/auth/login", strings.NewReader(fmt.Sprintf(`{"phone":%q,"password":"demo1234"}`, " "+phone[:3]+"-"+phone[3:]+" ")))
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)
			want := http.StatusUnauthorized
			if mode == "development" {
				want = http.StatusOK
			}
			if rec.Code != want {
				t.Fatalf("%s login %q: %d", phone, mode, rec.Code)
			}
			req = httptest.NewRequest("GET", "/v1/me", nil)
			req.AddCookie(&http.Cookie{Name: CookieName, Value: token})
			rec = httptest.NewRecorder()
			handler.ServeHTTP(rec, req)
			if rec.Code != want {
				t.Fatalf("%s restored session %q: %d", phone, mode, rec.Code)
			}
		}
		for _, path := range []string{"/v1/auth/register", "/v1/auth/password-reset"} {
			rec := httptest.NewRecorder()
			req := httptest.NewRequest("POST", path, strings.NewReader(fmt.Sprintf(`{"phone":%q,"password":"newpassword"}`, phone)))
			req.Header.Set(ServiceTokenHeader, "auth-test-service")
			handler.ServeHTTP(rec, req)
			if rec.Code != http.StatusForbidden {
				t.Fatalf("reserved %s: %d", path, rec.Code)
			}
		}
	}
}
