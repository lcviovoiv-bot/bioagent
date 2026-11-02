package auth

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/db"
)

func TestAuthorizedResetRevokesSessions(t *testing.T) {
	pool := demoPool(t)
	ctx := context.Background()
	t.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", "reset-test-service")
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	hash, err := HashPassword("old-password")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO users(id,phone,password_hash,display_name) VALUES ('reset-user','13900002222',$1,'reset-test')`, hash); err != nil {
		t.Fatal(err)
	}
	token, _, err := CreateSession(ctx, pool, "reset-user")
	if err != nil {
		t.Fatal(err)
	}
	h := &Handler{Pool: pool}
	for _, supplied := range []string{"", "wrong", "reset-test-service"} {
		req := httptest.NewRequest("POST", "/v1/auth/password-reset", strings.NewReader(`{"phone":"13900002222","password":"new-password"}`))
		req.Header.Set(ServiceTokenHeader, supplied)
		rec := httptest.NewRecorder()
		h.PasswordReset(rec, req)
		_, current, err := FindUserByPhone(ctx, pool, "13900002222")
		if err != nil {
			t.Fatal(err)
		}
		_, sessionErr := LookupSessionUser(ctx, pool, token)
		if supplied != "reset-test-service" {
			if rec.Code != http.StatusUnauthorized || current != hash || sessionErr != nil {
				t.Fatalf("unauthorized reset changed account: status=%d session=%v", rec.Code, sessionErr)
			}
		} else {
			if rec.Code != http.StatusOK || !CheckPassword(current, "new-password") || sessionErr == nil {
				t.Fatalf("authorized reset did not revoke: status=%d session=%v", rec.Code, sessionErr)
			}
		}
	}
}
