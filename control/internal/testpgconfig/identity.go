package testpgconfig

import (
	"context"
	"github.com/jackc/pgx/v5/pgxpool"
	"net"
	"os"
	"path/filepath"
	"regexp"
)

var decimalID = regexp.MustCompile(`^[0-9]{1,20}$`)

// Verify is a read-only query on the validated connection, before any DDL.
// The isolated runner records these expectations from its owned PG startup.
func Verify(ctx context.Context, p *pgxpool.Pool, cfg *pgxpool.Config) error {
	expectedID := os.Getenv("BIOAGENT_TEST_PG_SYSTEM_IDENTIFIER")
	expectedDir := os.Getenv("BIOAGENT_TEST_PG_DATA_DIRECTORY")
	if !decimalID.MatchString(expectedID) || !filepath.IsAbs(expectedDir) {
		return invalid
	}
	var id, dir, host, database, user string
	var port uint16
	if err := p.QueryRow(ctx, `SELECT system_identifier::text,current_setting('data_directory'),pg_catalog.host(pg_catalog.inet_server_addr()),inet_server_port(),current_database(),current_user FROM pg_control_system()`).Scan(&id, &dir, &host, &port, &database, &user); err != nil {
		return invalid
	}
	return verifyIdentity(cfg, expectedID, expectedDir, id, dir, host, port, database, user)
}
func verifyIdentity(cfg *pgxpool.Config, expectedID, expectedDir, id, dir, host string, port uint16, database, user string) error {
	if cfg == nil || cfg.ConnConfig == nil {
		return invalid
	}
	c := cfg.ConnConfig
	actual := net.ParseIP(host)
	expected := net.ParseIP(c.Host)
	if id != expectedID || filepath.Clean(dir) != filepath.Clean(expectedDir) || actual == nil || !actual.IsLoopback() || !actual.Equal(expected) || port != c.Port || database != c.Database || user != c.User {
		return invalid
	}
	return nil
}
