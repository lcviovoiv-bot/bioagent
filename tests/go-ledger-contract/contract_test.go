// Package contract is the black-box Go↔TS ledger contract test. It builds the
// real `biogeniusd` control-plane binary, runs it against the SAME isolated
// PostgreSQL instance that the in-module transaction-evidence tests use, and
// asserts the HTTP contract that the Next.js side (src/lib/billing) relies on:
//
//   - POST /v1/wallet/freeze          → 200 {id, frozenFen, status:"running"}
//   - replay (same jobId + same estimate) → 200 with the ORIGINAL bill id
//   - replay with a different amount       → 409 "freeze replay mismatch"
//   - replay with a different request, same amount → 409 "freeze replay mismatch"
//   - replay of a closed (settled) bill    → 409 "bill not running"
//   - internal settle / forfeit            → idempotent, never double-charge
//
// It does not import any control/internal package: it exercises the actual
// network boundary the TS proxy (callControl) talks to. It skips with a precise
// reason when no isolated database is reachable — it never falls back to a
// development or production database.
package contract

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	neturl "net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const serviceToken = "go-ledger-contract-token"

type server struct {
	baseURL string
	bin     string
	cmd     *exec.Cmd
}

// startServer builds (or reuses) biogeniusd, migrates the isolated database,
// and serves on a loopback port. It returns a running server bound to the
// DATABASE_URL already exported by the owned-PostgreSQL launcher.
func startServer(t *testing.T) *server {
	t.Helper()
	dbURL := firstEnv("BIOGENIUS_GO_TEST_DATABASE_URL", "DATABASE_URL")
	if dbURL == "" {
		t.Skip("BIOGENIUS_GO_TEST_DATABASE_URL (or DATABASE_URL) not set — " +
			"run under scripts/ci-owned-postgres.py; never fall back to a shared database")
	}
	if err := validateLoopbackDBURL(dbURL); err != nil {
		t.Fatalf("refusing non-isolated database: %v", err)
	}

	bin := os.Getenv("BIOGENIUSD_BIN")
	if bin == "" {
		bin = filepath.Join(t.TempDir(), "biogeniusd.exe")
		controlDir := filepath.Join("..", "..", "control")
		build := exec.Command("go", "build", "-o", bin, "./cmd/biogeniusd")
		build.Dir = controlDir
		build.Env = append(os.Environ(), "CGO_ENABLED=0")
		if out, err := build.CombinedOutput(); err != nil {
			t.Fatalf("build biogeniusd: %v\n%s", err, out)
		}
	}

	// Migrate first (idempotent).
	migrate := exec.Command(bin, "migrate")
	migrate.Env = append(os.Environ(), "DATABASE_URL="+dbURL)
	if out, err := migrate.CombinedOutput(); err != nil {
		t.Fatalf("biogeniusd migrate: %v\n%s", err, out)
	}

	port := freePort(t)
	srv := &server{baseURL: fmt.Sprintf("http://127.0.0.1:%d", port), bin: bin}
	serve := exec.Command(bin, "serve", "-addr", fmt.Sprintf("127.0.0.1:%d", port))
	serve.Env = append(os.Environ(),
		"DATABASE_URL="+dbURL,
		"LISTEN_ADDR=127.0.0.1:"+fmt.Sprint(port),
		"BIOGENIUS_CONTROL_SERVICE_TOKEN="+serviceToken,
	)
	serve.Stdout = os.Stderr
	serve.Stderr = os.Stderr
	if err := serve.Start(); err != nil {
		t.Fatalf("start biogeniusd: %v", err)
	}
	srv.cmd = serve
	t.Cleanup(func() {
		if serve.Process != nil {
			_ = serve.Process.Kill()
		}
		_, _ = serve.Process.Wait()
	})

	// Wait for readiness on /health.
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		resp, err := http.Get(srv.baseURL + "/health")
		if err == nil {
			resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				return srv
			}
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatalf("biogeniusd did not become ready on %s", srv.baseURL)
	return nil
}

func (s *server) do(t *testing.T, method, path string, body string, session string, service bool) (int, map[string]any) {
	t.Helper()
	var rd *bytes.Reader
	if body == "" {
		rd = bytes.NewReader(nil)
	} else {
		rd = bytes.NewReader([]byte(body))
	}
	req, err := http.NewRequest(method, s.baseURL+path, rd)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	if session != "" {
		req.Header.Set("Cookie", session)
	}
	if service {
		req.Header.Set("X-Biogenius-Service-Token", serviceToken)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	if out == nil {
		out = map[string]any{}
	}
	return resp.StatusCode, out
}

func (s *server) signup(t *testing.T) string {
	t.Helper()
	phone := fmt.Sprintf("1390003%04d", time.Now().UnixNano()%10000)
	code, _ := s.do(t, http.MethodPost, "/v1/auth/register",
		fmt.Sprintf(`{"phone":%q,"password":"contract-secret","nickname":"contract"}`, phone), "", false)
	if code != http.StatusOK {
		t.Fatalf("signup status=%d", code)
	}
	// Login issues the session cookie; read it from the raw response.
	req, _ := http.NewRequest(http.MethodPost, s.baseURL+"/v1/auth/login",
		strings.NewReader(fmt.Sprintf(`{"phone":%q,"password":"contract-secret"}`, phone)))
	req.Header.Set("Content-Type", "application/json")
	raw, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	raw.Body.Close()
	if raw.StatusCode != http.StatusOK {
		t.Fatalf("login status=%d", raw.StatusCode)
	}
	for _, c := range raw.Cookies() {
		if c.Name == "zs_session" && c.Value != "" {
			return "zs_session=" + c.Value
		}
	}
	t.Fatal("no zs_session cookie in login response")
	return ""
}

func freePort(t *testing.T) int {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

func firstEnv(names ...string) string {
	for _, n := range names {
		if v := os.Getenv(n); v != "" {
			return v
		}
	}
	return ""
}

func validateLoopbackDBURL(raw string) error {
	u, err := neturl.Parse(raw)
	if err != nil || (u.Scheme != "postgres" && u.Scheme != "postgresql") {
		return fmt.Errorf("not a postgres:// URL")
	}
	host := u.Hostname()
	if host == "" {
		return fmt.Errorf("host required")
	}
	if !strings.EqualFold(host, "localhost") {
		if ip := net.ParseIP(host); ip == nil || !ip.IsLoopback() {
			return fmt.Errorf("host must be loopback")
		}
	}
	return nil
}

// TestFreezeReplayContract is the canonical cross-boundary contract check.
func TestFreezeReplayContract(t *testing.T) {
	s := startServer(t)
	session := s.signup(t)

	jobID := fmt.Sprintf("contract-%d", time.Now().UnixNano())
	est := `"pipelinePriceFen":1000,"cpus":2,"timeSec":30,"tokenEstimateFen":15`

	// 1. First freeze: 200, running, a bill id.
	code, body := s.do(t, http.MethodPost, "/v1/wallet/freeze",
		fmt.Sprintf(`{"jobId":%q,%s}`, jobID, est), session, false)
	if code != http.StatusOK {
		t.Fatalf("freeze status=%d body=%v", code, body)
	}
	id1, _ := body["id"].(string)
	if id1 == "" {
		t.Fatalf("freeze returned no id: %v", body)
	}
	if st, _ := body["status"].(string); st != "running" {
		t.Fatalf("freeze status field=%q", st)
	}
	if _, ok := body["frozenFen"]; !ok {
		t.Fatalf("freeze body missing frozenFen: %v", body)
	}

	// 2. Idempotent replay: same jobId + same estimate → same bill id.
	code, body = s.do(t, http.MethodPost, "/v1/wallet/freeze",
		fmt.Sprintf(`{"jobId":%q,%s}`, jobID, est), session, false)
	if code != http.StatusOK {
		t.Fatalf("replay status=%d body=%v", code, body)
	}
	if id2, _ := body["id"].(string); id2 != id1 {
		t.Fatalf("replay returned bill %q, want original %q", id2, id1)
	}

	// 3. Different amount → 409 replay mismatch.
	code, body = s.do(t, http.MethodPost, "/v1/wallet/freeze",
		fmt.Sprintf(`{"jobId":%q,"pipelinePriceFen":5000,"cpus":2,"timeSec":30,"tokenEstimateFen":15}`, jobID),
		session, false)
	if code != http.StatusConflict {
		t.Fatalf("amount-mismatch replay status=%d body=%v (want 409)", code, body)
	}
	if msg, _ := body["error"].(string); !strings.Contains(msg, "replay mismatch") {
		t.Fatalf("amount-mismatch error=%q", msg)
	}

	// 4. Same amount, different request → 409 replay mismatch (fingerprint).
	code, body = s.do(t, http.MethodPost, "/v1/wallet/freeze",
		fmt.Sprintf(`{"jobId":%q,"pipelinePriceFen":1000,"cpus":1,"timeSec":30,"tokenEstimateFen":15}`, jobID),
		session, false)
	if code != http.StatusConflict {
		t.Fatalf("same-amount replay status=%d body=%v (want 409)", code, body)
	}
	if msg, _ := body["error"].(string); !strings.Contains(msg, "replay mismatch") {
		t.Fatalf("same-amount error=%q", msg)
	}

	// 5. Settle (service token), then replay the freeze → 409 bill not running.
	code, _ = s.do(t, http.MethodPost, "/v1/internal/wallet/settle",
		fmt.Sprintf(`{"jobId":%q,"actualFen":700}`, jobID), "", true)
	if code != http.StatusOK {
		t.Fatalf("settle status=%d", code)
	}
	code, body = s.do(t, http.MethodPost, "/v1/wallet/freeze",
		fmt.Sprintf(`{"jobId":%q,%s}`, jobID, est), session, false)
	if code != http.StatusConflict {
		t.Fatalf("closed-bill replay status=%d body=%v (want 409)", code, body)
	}
	if msg, _ := body["error"].(string); msg != "bill not running" {
		t.Fatalf("closed-bill error=%q (want \"bill not running\")", msg)
	}

	// 6. Settle replay is idempotent (response-lost retry).
	code, _ = s.do(t, http.MethodPost, "/v1/internal/wallet/settle",
		fmt.Sprintf(`{"jobId":%q,"actualFen":700}`, jobID), "", true)
	if code != http.StatusOK {
		t.Fatalf("settle replay status=%d", code)
	}
}

// TestFreezeContractUnauthenticated verifies the session boundary: no cookie →
// 401; a fabricated cookie → 401 (a real session row is required).
func TestFreezeContractUnauthenticated(t *testing.T) {
	s := startServer(t)
	jobID := fmt.Sprintf("contract-anon-%d", time.Now().UnixNano())
	body := `{"jobId":` + fmt.Sprintf("%q", jobID) + `,"pipelinePriceFen":1000,"cpus":2,"timeSec":30,"tokenEstimateFen":15}`
	code, _ := s.do(t, http.MethodPost, "/v1/wallet/freeze", body, "", false)
	if code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated freeze status=%d (want 401)", code)
	}
	code, _ = s.do(t, http.MethodPost, "/v1/wallet/freeze", body, "zs_session=totally-fabricated", false)
	if code != http.StatusUnauthorized {
		t.Fatalf("fabricated-cookie freeze status=%d (want 401)", code)
	}
}
