// Package testfunding is only a disposable PostgreSQL test fixture. Production
// never calls it. Each test gets a fresh database, independent installer and
// two restricted LOGIN roles; the application never receives installer access.
package testfunding

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/db"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/funding"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/testpgconfig"
	"os"
	"testing"
	"time"
)

func nonce() string {
	var b [12]byte
	if _, e := rand.Read(b[:]); e != nil {
		panic(e)
	}
	return hex.EncodeToString(b[:])
}
func Pool(t *testing.T, key string) *pgxpool.Pool {
	runtime, _ := PoolWithInstaller(t, key)
	return runtime
}

// PoolWithInstaller exposes the installer separately for fixture DDL.
func PoolWithInstaller(t *testing.T, key string) (runtime, installer *pgxpool.Pool) {
	t.Helper()
	raw := os.Getenv(key)
	if raw == "" {
		t.Skip(key + " required; no development/production fallback")
	}
	if os.Getenv("BIOAGENT_ISOLATED_PG_CLUSTER") != "1" {
		t.Fatal("explicit disposable PostgreSQL cluster required")
	}
	cfg, err := testpgconfig.Parse(raw, "bioagent_funding_test_", "bioagent_wb4r_")
	if err != nil {
		t.Fatal("unsafe isolated test connection")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	admin, err := pgxpool.NewWithConfig(ctx, cfg.Copy())
	if err != nil {
		t.Fatal("test installer connection failed")
	}
	t.Cleanup(admin.Close)
	if err = testpgconfig.Verify(ctx, admin, cfg); err != nil {
		t.Fatal("isolated server identity mismatch before DDL", err)
	}
	suffix := nonce()
	database := "bioagent_funding_test_" + suffix
	runtimeRole, legacyRole := "fi_rt_"+suffix, "fi_old_"+suffix
	if _, err = admin.Exec(ctx, "CREATE DATABASE "+pgx.Identifier{database}.Sanitize()); err != nil {
		t.Fatal("fresh isolated database creation failed")
	}
	// Whole disposable DB cleanup replaces deletion of immutable account scopes.
	t.Cleanup(func() {
		if runtime != nil {
			runtime.Close()
		}
		if installer != nil {
			installer.Close()
		}
		c, done := context.WithTimeout(context.Background(), 15*time.Second)
		defer done()
		if _, e := admin.Exec(c, "DROP DATABASE "+pgx.Identifier{database}.Sanitize()+" WITH (FORCE)"); e != nil {
			t.Error("test database cleanup failed")
		}
		for _, r := range []string{runtimeRole, legacyRole} {
			if _, e := admin.Exec(c, "DROP ROLE IF EXISTS "+pgx.Identifier{r}.Sanitize()); e != nil {
				t.Error("test role cleanup failed")
			}
		}
	})
	cfg.ConnConfig.Database = database
	installer, err = pgxpool.NewWithConfig(ctx, cfg.Copy())
	if err != nil {
		t.Fatal("installer pool failed")
	}
	if err = testpgconfig.Verify(ctx, installer, cfg); err != nil {
		t.Fatal("child server identity mismatch before DDL", err)
	}
	if err = db.Migrate(ctx, installer); err != nil {
		t.Fatal("explicit test baseline install failed", err)
	}
	if err = funding.Install(ctx, installer); err != nil {
		t.Fatal("explicit test funding install failed", err)
	}
	if _, err = installer.Exec(ctx, "REVOKE CREATE ON SCHEMA public FROM PUBLIC"); err != nil {
		t.Fatal(err)
	}
	for _, role := range []string{runtimeRole, legacyRole} {
		password := nonce() + nonce()
		ident := pgx.Identifier{role}.Sanitize()
		if _, err = installer.Exec(ctx, "CREATE ROLE "+ident+" LOGIN PASSWORD '"+password+"'"); err != nil {
			t.Fatal("test role creation failed")
		}
		for _, sql := range []string{
			"GRANT USAGE ON SCHEMA public,bioagent_funding TO " + ident,
			"GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO " + ident,
			"GRANT SELECT ON bioagent_funding.scopes,bioagent_funding.snapshots,bioagent_funding.snapshot_items,bioagent_funding.never_sent_jobs TO " + ident,
			"GRANT SELECT,INSERT,UPDATE ON bioagent_funding.operations TO " + ident,
			"GRANT EXECUTE ON FUNCTION bioagent_funding.ensure_scope(text) TO " + ident, "GRANT EXECUTE ON FUNCTION bioagent_funding.create_insufficient_job(text,text,integer,integer,integer,bigint,bigint,bigint) TO " + ident,
		} {
			if _, err = installer.Exec(ctx, sql); err != nil {
				t.Fatal("restricted test grant failed")
			}
		}
		if role == runtimeRole {
			r := cfg.Copy()
			r.ConnConfig.User = role
			r.ConnConfig.Password = password
			runtime, err = pgxpool.NewWithConfig(ctx, r)
			if err != nil {
				t.Fatal("runtime test pool failed")
			}
		}
	}
	t.Setenv("BIOAGENT_FUNDING_WRITER_ROLES", runtimeRole+","+legacyRole)
	if err = funding.AssertReady(ctx, runtime); err != nil {
		t.Fatal("restricted runtime readiness failed", err)
	}
	return runtime, installer
}
