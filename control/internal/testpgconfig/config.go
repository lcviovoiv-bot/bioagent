// Package testpgconfig validates disposable test connections without networking.
package testpgconfig

import (
	"errors"
	"github.com/jackc/pgx/v5/pgxpool"
	"net"
	"net/url"
	"os"
	"strconv"
	"strings"
)

var invalid = errors.New("unsafe isolated PostgreSQL configuration")

// Parse rejects all ambient PG settings and URI overrides before pgx parsing.
// Callers must use the returned config with NewWithConfig, never reparse raw.
func Parse(raw string, prefixes ...string) (*pgxpool.Config, error) {
	for _, entry := range os.Environ() {
		key, value, _ := strings.Cut(entry, "=")
		if strings.HasPrefix(strings.ToUpper(key), "PG") && value != "" {
			return nil, invalid
		}
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "postgres" && u.Scheme != "postgresql") || u.Opaque != "" || u.Fragment != "" || u.User == nil || u.User.Username() == "" {
		return nil, invalid
	}
	host := u.Hostname()
	ip := net.ParseIP(host)
	if ip == nil || !ip.IsLoopback() {
		return nil, invalid
	}
	port, err := strconv.ParseUint(u.Port(), 10, 16)
	if err != nil || port == 0 {
		return nil, invalid
	}
	database := strings.TrimPrefix(u.Path, "/")
	allowed := false
	for _, prefix := range prefixes {
		if prefix != "" && strings.HasPrefix(database, prefix) {
			allowed = true
		}
	}
	if !allowed || database == "" || strings.ContainsAny(database, "/\\") {
		return nil, invalid
	}
	query, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return nil, invalid
	}
	for key, values := range query {
		if len(values) != 1 {
			return nil, invalid
		}
		switch key {
		case "sslmode":
			if values[0] != "disable" && values[0] != "require" && values[0] != "verify-full" {
				return nil, invalid
			}
		case "connect_timeout":
			n, e := strconv.Atoi(values[0])
			if e != nil || n < 1 || n > 60 {
				return nil, invalid
			}
		default:
			return nil, invalid
		}
	}
	// An explicit mode avoids ambient/default multi-host/TLS policy surprises.
	if query.Get("sslmode") == "" {
		return nil, invalid
	}
	cfg, err := pgxpool.ParseConfig(raw)
	if err != nil {
		return nil, invalid
	}
	password, _ := u.User.Password()
	c := cfg.ConnConfig
	if c.Host != host || c.Port != uint16(port) || c.Database != database || c.User != u.User.Username() || c.Password != password {
		return nil, invalid
	}
	for _, fallback := range c.Fallbacks {
		if fallback == nil || fallback.Host != host || fallback.Port != uint16(port) {
			return nil, invalid
		}
	}
	return cfg, nil
}
