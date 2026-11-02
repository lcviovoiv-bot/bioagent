package billing

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPublicRechargeCannotMintCredit(t *testing.T) {
	for _, body := range []string{
		`{"amountFen":100,"idempotencyKey":"payment:made-up"}`,
		`{"amountFen":100,"sandbox":true}`,
		`{}`, `invalid`,
	} {
		h := &Handler{} // Must not touch even a missing database/session.
		rec := httptest.NewRecorder()
		h.Recharge(rec, httptest.NewRequest(http.MethodPost, "/v1/wallet/recharge", strings.NewReader(body)))
		if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "verified_payment_required") {
			t.Fatalf("unexpected response %d %s", rec.Code, rec.Body.String())
		}
	}
}

func TestPublicRechargeStillRequiresAuthentication(t *testing.T) {
	mux := http.NewServeMux()
	(&Handler{}).Register(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/v1/wallet/recharge", strings.NewReader(`{"amountFen":100}`)))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous status=%d", rec.Code)
	}
}
