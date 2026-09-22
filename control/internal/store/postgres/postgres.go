// Package postgres opens the optional control-plane database.
// Serve does not require it; tests skip when CONTROL_DATABASE_URL is unset.
package postgres

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
)

// ErrNotConfigured is returned when the DSN is empty or not Postgres.
var ErrNotConfigured = errors.New("postgres not configured")

// Open pings Postgres. A non-postgres DSN returns ErrNotConfigured.
func Open(ctx context.Context, dsn string) (*sql.DB, error) {
	if !isPostgres(dsn) {
		return nil, ErrNotConfigured
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		return nil, err
	}
	pingCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	if err := db.PingContext(pingCtx); err != nil {
		_ = db.Close()
		return nil, err
	}
	return db, nil
}

// Migrate applies schemaSQL. Statements are split on semicolons.
func Migrate(ctx context.Context, db *sql.DB, schemaSQL string) error {
	if db == nil {
		return ErrNotConfigured
	}
	for _, stmt := range strings.Split(schemaSQL, ";") {
		stmt = stripComments(stmt)
		if stmt == "" {
			continue
		}
		if _, err := db.ExecContext(ctx, stmt); err != nil {
			return err
		}
	}
	return nil
}

func stripComments(stmt string) string {
	var b strings.Builder
	for _, line := range strings.Split(stmt, "\n") {
		if strings.HasPrefix(strings.TrimSpace(line), "--") {
			continue
		}
		b.WriteString(line)
		b.WriteByte('\n')
	}
	return strings.TrimSpace(b.String())
}

func isPostgres(dsn string) bool {
	dsn = strings.TrimSpace(dsn)
	return strings.HasPrefix(dsn, "postgres://") || strings.HasPrefix(dsn, "postgresql://")
}
