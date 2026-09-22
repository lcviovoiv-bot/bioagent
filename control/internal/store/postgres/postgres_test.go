package postgres

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
)

func TestOpenWithoutPostgres(t *testing.T) {
	_, err := Open(context.Background(), "")
	if !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("err=%v", err)
	}
}

func TestMigrateSkipsWithoutPostgres(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("CONTROL_DATABASE_URL"))
	if dsn == "" || (!strings.HasPrefix(dsn, "postgres://") && !strings.HasPrefix(dsn, "postgresql://")) {
		t.Skip("CONTROL_DATABASE_URL is not set to postgres; skipping")
	}
	ctx := context.Background()
	db, err := Open(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	schema, err := os.ReadFile("../../../deploy/schema.sql")
	if err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, db, string(schema)); err != nil {
		t.Fatal(err)
	}
}
