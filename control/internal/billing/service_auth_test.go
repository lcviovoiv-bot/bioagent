package billing

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestInternalCreditRequiresServiceToken(t *testing.T) {
	h := &Handler{}
	body := strings.NewReader(`{"phone":"13800000000","amountFen":100,"note":"n","idempotencyKey":"payment:x"}`)
	req := httptest.NewRequest(http.MethodPost, "/v1/internal/wallet/credit", body)
	rec := httptest.NewRecorder()
	prev := os.Getenv("BIOGENIUS_CONTROL_SERVICE_TOKEN")
	t.Cleanup(func() { _ = os.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", prev) })

	_ = os.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", "")
	h.InternalCredit(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("unset token status=%d body=%s", rec.Code, rec.Body.String())
	}

	_ = os.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", "svc-secret")
	req = httptest.NewRequest(http.MethodPost, "/v1/internal/wallet/credit", strings.NewReader(`{"phone":"13800000000","amountFen":100,"idempotencyKey":"payment:x"}`))
	req.Header.Set("X-Biogenius-Service-Token", "nope")
	rec = httptest.NewRecorder()
	h.InternalCredit(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("bad token status=%d body=%s", rec.Code, rec.Body.String())
	}
}

func TestInternalCreditLookupRequiresServiceToken(t *testing.T) {
	h := &Handler{}
	prev := os.Getenv("BIOGENIUS_CONTROL_SERVICE_TOKEN")
	t.Cleanup(func() { _ = os.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", prev) })
	_ = os.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", "")
	req := httptest.NewRequest(http.MethodPost, "/v1/internal/wallet/credit/lookup", strings.NewReader(`{"phone":"13800138000","idempotencyKey":"payment:pay_x"}`))
	rec := httptest.NewRecorder()
	h.InternalCreditLookup(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("unset token status=%d", rec.Code)
	}
	_ = os.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", "svc-secret")
	req = httptest.NewRequest(http.MethodPost, "/v1/internal/wallet/credit/lookup", strings.NewReader(`{"phone":"13800138000","idempotencyKey":"payment:pay_x"}`))
	req.Header.Set("X-Biogenius-Service-Token", "nope")
	rec = httptest.NewRecorder()
	h.InternalCreditLookup(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("bad token status=%d", rec.Code)
	}
}

func TestInternalSettleRequiresServiceToken(t *testing.T) {
	h := &Handler{}
	prev := os.Getenv("BIOGENIUS_CONTROL_SERVICE_TOKEN")
	t.Cleanup(func() { _ = os.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", prev) })
	_ = os.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", "")
	req := httptest.NewRequest(http.MethodPost, "/v1/internal/wallet/settle", strings.NewReader(`{"jobId":"job_1","actualFen":10}`))
	rec := httptest.NewRecorder()
	h.InternalSettle(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("unset token status=%d", rec.Code)
	}
	_ = os.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", "svc-secret")
	req = httptest.NewRequest(http.MethodPost, "/v1/internal/wallet/forfeit", strings.NewReader(`{"jobId":"job_1","actualFen":10}`))
	req.Header.Set("X-Biogenius-Service-Token", "nope")
	rec = httptest.NewRecorder()
	h.InternalForfeit(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("bad token status=%d", rec.Code)
	}
}
