package httpapi

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/lcviovoiv-bot/BioGenius/control/internal/store"
)

func TestLoginMeJobFlow(t *testing.T) {
	h := New(store.New(), nil)
	token := login(t, h)

	me := get(t, h, "/v1/auth/me", token, "")
	if me["phone"] != store.DemoPhone {
		t.Fatalf("me=%v", me)
	}

	mismatch := httptest.NewRequest(http.MethodGet, "/v1/auth/me", nil)
	mismatch.Header.Set("Authorization", "Bearer "+token)
	mismatch.Header.Set("X-User-Id", "other")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, mismatch)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("mismatch status=%d body=%s", rec.Code, rec.Body.String())
	}

	noAuth := httptest.NewRecorder()
	h.ServeHTTP(noAuth, httptest.NewRequest(http.MethodGet, "/v1/wallet", nil))
	if noAuth.Code != http.StatusUnauthorized {
		t.Fatalf("wallet status=%d", noAuth.Code)
	}

	body := bytes.NewBufferString(`{"pipelineId":"plot-agent-v1","cpus":1,"timeSec":60}`)
	req := httptest.NewRequest(http.MethodPost, "/v1/jobs", body)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("submit status=%d body=%s", rec.Code, rec.Body.String())
	}
	var job map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &job); err != nil {
		t.Fatal(err)
	}
	if job["status"] != "running" || job["adapter"] != "mock" {
		t.Fatalf("job=%v", job)
	}
	ext, _ := job["externalId"].(string)
	if len(ext) < 5 || ext[:5] == "yh-" {
		t.Fatalf("externalId=%s", ext)
	}

	synced := get(t, h, "/v1/jobs/"+job["id"].(string), token, "")
	if synced["status"] != "completed" || synced["billStatus"] != "settled" {
		t.Fatalf("synced=%v", synced)
	}

	wallet := get(t, h, "/v1/wallet", token, "")
	frozen, _ := wallet["frozenFen"].(float64)
	if frozen != 0 {
		t.Fatalf("wallet=%v", wallet)
	}
}

func TestInsufficientBalanceLeavesWallet(t *testing.T) {
	h := New(store.New(), nil)
	token := login(t, h)
	before := get(t, h, "/v1/wallet", token, "")
	body := bytes.NewBufferString(`{"pipelineId":"biogenius-v1","cpus":64,"timeSec":360000}`)
	req := httptest.NewRequest(http.MethodPost, "/v1/jobs", body)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	after := get(t, h, "/v1/wallet", token, "")
	if after["availableFen"] != before["availableFen"] || after["frozenFen"] != before["frozenFen"] {
		t.Fatalf("before=%v after=%v", before, after)
	}
}

func TestHealth(t *testing.T) {
	h := New(store.New(), nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if rec.Code != http.StatusOK {
		t.Fatal(rec.Body.String())
	}
}

func login(t *testing.T, h http.Handler) string {
	t.Helper()
	body := bytes.NewBufferString(`{"phone":"13800000000","password":"demo1234"}`)
	req := httptest.NewRequest(http.MethodPost, "/v1/auth/login", body)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("login status=%d body=%s", rec.Code, rec.Body.String())
	}
	var out struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || out.Token == "" {
		t.Fatalf("token err=%v body=%s", err, rec.Body.String())
	}
	if rec.Result().Cookies()[0].Name != "zs_session" {
		t.Fatal("missing session cookie")
	}
	return out.Token
}

func get(t *testing.T, h http.Handler, path, token, user string) map[string]any {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.Header.Set("Authorization", "Bearer "+token)
	if user != "" {
		req.Header.Set("X-User-Id", user)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		b, _ := io.ReadAll(rec.Body)
		t.Fatalf("%s status=%d body=%s", path, rec.Code, b)
	}
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}
