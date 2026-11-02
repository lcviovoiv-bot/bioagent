package auth

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestMutatingAuthRequiresServiceBeforeDatabase(t *testing.T) {
	h := &Handler{}
	for _, path := range []string{"/v1/auth/register", "/v1/auth/password-reset"} {
		for _, tc := range []struct {
			configured, supplied string
			want                 int
		}{
			{"", "", 503}, {"test-service", "", 401}, {"test-service", "wrong", 401}, {"test-service", "test-service", 503},
		} {
			t.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", tc.configured)
			req := httptest.NewRequest("POST", path, strings.NewReader(`{"phone":"13900001111","password":"secret123"}`))
			req.Header.Set(ServiceTokenHeader, tc.supplied)
			mux := http.NewServeMux()
			h.Register(mux)
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("%s: got %d want %d", path, rec.Code, tc.want)
			}
			if tc.supplied == "test-service" && !strings.Contains(rec.Body.String(), "db unavailable") {
				t.Fatal("authorized request did not reach database gate")
			}
			if tc.configured != "" && tc.supplied != "test-service" && strings.Contains(rec.Body.String(), "db unavailable") {
				t.Fatal("unauthorized request reached database")
			}
		}
	}
}

func TestLoginDoesNotRequireServiceToken(t *testing.T) {
	t.Setenv("BIOGENIUS_CONTROL_SERVICE_TOKEN", "test-service")
	rec := httptest.NewRecorder()
	(&Handler{}).Login(rec, httptest.NewRequest("POST", "/v1/auth/login", strings.NewReader(`{}`)))
	if rec.Code != 503 || !strings.Contains(rec.Body.String(), "db unavailable") {
		t.Fatal("login unexpectedly service gated")
	}
}
