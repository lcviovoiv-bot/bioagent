package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const cookieName = "zs_session"

type apiClient struct {
	base   string
	jar    http.CookieJar
	http   *http.Client
	sessPath string
}

func sessionPath() string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" || home == "/" {
		return "/tmp/biogenius-session"
	}
	return filepath.Join(home, ".biogenius", "session")
}

func apiBase() string {
	if v := strings.TrimSpace(os.Getenv("BIOGENIUS_API")); v != "" {
		return strings.TrimRight(v, "/")
	}
	return "http://127.0.0.1:18080"
}

func newClient() (*apiClient, error) {
	jar, err := cookiejar.New(nil)
	if err != nil {
		return nil, err
	}
	c := &apiClient{
		base:     apiBase(),
		jar:      jar,
		sessPath: sessionPath(),
		http: &http.Client{
			Jar:     jar,
			Timeout: 30 * time.Second,
		},
	}
	if err := c.loadSession(); err != nil {
		return nil, err
	}
	return c, nil
}

func (c *apiClient) loadSession() error {
	b, err := os.ReadFile(c.sessPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	token := strings.TrimSpace(string(b))
	if token == "" {
		return nil
	}
	u, err := url.Parse(c.base)
	if err != nil {
		return err
	}
	c.jar.SetCookies(u, []*http.Cookie{{
		Name:  cookieName,
		Value: token,
		Path:  "/",
	}})
	return nil
}

func (c *apiClient) saveSession() error {
	u, err := url.Parse(c.base)
	if err != nil {
		return err
	}
	var token string
	for _, ck := range c.jar.Cookies(u) {
		if ck.Name == cookieName && ck.Value != "" {
			token = ck.Value
			break
		}
	}
	if token == "" {
		_ = os.Remove(c.sessPath)
		return nil
	}
	dir := filepath.Dir(c.sessPath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	return os.WriteFile(c.sessPath, []byte(token+"\n"), 0o600)
}

func (c *apiClient) clearSession() error {
	u, err := url.Parse(c.base)
	if err != nil {
		return err
	}
	c.jar.SetCookies(u, []*http.Cookie{{
		Name:   cookieName,
		Value:  "",
		Path:   "/",
		MaxAge: -1,
	}})
	_ = os.Remove(c.sessPath)
	return nil
}

func (c *apiClient) do(method, path string, body any) (int, []byte, error) {
	var rdr io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return 0, nil, err
		}
		rdr = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, c.base+path, rdr)
	if err != nil {
		return 0, nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return resp.StatusCode, nil, err
	}
	if err := c.saveSession(); err != nil {
		return resp.StatusCode, data, fmt.Errorf("save session: %w", err)
	}
	return resp.StatusCode, data, nil
}

func (c *apiClient) mustOK(code int, data []byte, want ...int) error {
	ok := false
	if len(want) == 0 {
		ok = code >= 200 && code < 300
	} else {
		for _, w := range want {
			if code == w {
				ok = true
				break
			}
		}
	}
	if ok {
		return nil
	}
	msg := strings.TrimSpace(string(data))
	var er struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(data, &er) == nil && er.Error != "" {
		msg = er.Error
	}
	return fmt.Errorf("HTTP %d: %s", code, msg)
}

func prettyJSON(data []byte) string {
	var v any
	if err := json.Unmarshal(data, &v); err != nil {
		return string(data)
	}
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return string(data)
	}
	return string(b)
}
