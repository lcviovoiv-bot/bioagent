// Package client is the small HTTP client used by bgctl and biogeniusd worker.
package client

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// Client talks to biogeniusd.
type Client struct {
	BaseURL string
	Token   string
	HTTP    *http.Client
}

// User is the public account payload.
type User struct {
	ID       string `json:"id"`
	Phone    string `json:"phone"`
	Nickname string `json:"nickname"`
}

// Wallet is available and frozen fen.
type Wallet struct {
	AvailableFen int64 `json:"availableFen"`
	FrozenFen    int64 `json:"frozenFen"`
}

// Job is a control-plane job.
type Job struct {
	ID         string `json:"id"`
	PipelineID string `json:"pipelineId"`
	Status     string `json:"status"`
	Adapter    string `json:"adapter"`
	ExternalID string `json:"externalId"`
	BillID     string `json:"billId"`
	BillStatus string `json:"billStatus"`
	FrozenFen  int64  `json:"frozenFen"`
}

func (c *Client) http() *http.Client {
	if c.HTTP != nil {
		return c.HTTP
	}
	return &http.Client{Timeout: 15 * time.Second}
}

func (c *Client) base() string {
	return strings.TrimRight(c.BaseURL, "/")
}

// Login exchanges phone and password for a session token.
func (c *Client) Login(phone, password string) (string, User, error) {
	var out struct {
		Token string `json:"token"`
		User  User   `json:"user"`
		Error string `json:"error"`
	}
	if err := c.do(http.MethodPost, "/v1/auth/login", map[string]string{
		"phone":    phone,
		"password": password,
	}, &out, false); err != nil {
		return "", User{}, err
	}
	if out.Error != "" || out.Token == "" {
		if out.Error == "" {
			out.Error = "login failed"
		}
		return "", User{}, fmt.Errorf("%s", out.Error)
	}
	c.Token = out.Token
	return out.Token, out.User, nil
}

// Me returns the caller.
func (c *Client) Me() (User, error) {
	var user User
	err := c.do(http.MethodGet, "/v1/auth/me", nil, &user, true)
	return user, err
}

// Wallet returns the caller wallet.
func (c *Client) Wallet() (Wallet, error) {
	var w Wallet
	err := c.do(http.MethodGet, "/v1/wallet", nil, &w, true)
	return w, err
}

// SubmitJob freezes funds and starts a mock job.
func (c *Client) SubmitJob(pipeline string, cpus, timeSec int) (Job, error) {
	var job Job
	err := c.do(http.MethodPost, "/v1/jobs", map[string]any{
		"pipelineId": pipeline,
		"cpus":       cpus,
		"timeSec":    timeSec,
	}, &job, true)
	return job, err
}

// ListJobs returns the caller's jobs.
func (c *Client) ListJobs() ([]Job, error) {
	var out struct {
		Jobs []Job `json:"jobs"`
	}
	if err := c.do(http.MethodGet, "/v1/jobs", nil, &out, true); err != nil {
		return nil, err
	}
	return out.Jobs, nil
}

// SyncJob completes a mock job when it is still running.
func (c *Client) SyncJob(id string) (Job, error) {
	var job Job
	err := c.do(http.MethodPost, "/v1/jobs/"+id+"/sync", map[string]any{}, &job, true)
	return job, err
}

func (c *Client) do(method, path string, body any, dst any, auth bool) error {
	var r io.Reader
	if body != nil {
		buf, err := json.Marshal(body)
		if err != nil {
			return err
		}
		r = bytes.NewReader(buf)
	}
	req, err := http.NewRequest(method, c.base()+path, r)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if auth {
		if c.Token == "" {
			return fmt.Errorf("not logged in")
		}
		req.Header.Set("Authorization", "Bearer "+c.Token)
	}
	res, err := c.http().Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return err
	}
	if res.StatusCode >= 300 {
		var env struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(raw, &env)
		if env.Error == "" {
			env.Error = strings.TrimSpace(string(raw))
		}
		return fmt.Errorf("%s: %s", res.Status, env.Error)
	}
	if dst == nil || len(raw) == 0 {
		return nil
	}
	return json.Unmarshal(raw, dst)
}
