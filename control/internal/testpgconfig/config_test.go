package testpgconfig

import (
	"os"
	"strings"
	"testing"
)

func cleanEnvironment(t *testing.T) {
	t.Helper()
	for _, entry := range os.Environ() {
		key, _, _ := strings.Cut(entry, "=")
		if strings.HasPrefix(strings.ToUpper(key), "PG") {
			t.Setenv(key, "")
		}
	}
}

const good = "postgres://test:synthetic@127.0.0.1:5432/bioagent_funding_test_parse?sslmode=disable"

func TestParseExactIdentityWithoutNetwork(t *testing.T) {
	cleanEnvironment(t)
	cfg, err := Parse(good, "bioagent_funding_test_")
	if err != nil {
		t.Fatal(err)
	}
	if cfg.ConnConfig.Host != "127.0.0.1" || cfg.ConnConfig.Port != 5432 || cfg.ConnConfig.Database != "bioagent_funding_test_parse" {
		t.Fatal("effective identity mismatch")
	}
}
func TestParseRejectsQueryIdentityOverridesWithoutNetwork(t *testing.T) {
	cleanEnvironment(t)
	for _, key := range []string{"host", "port", "database", "dbname", "user", "password", "service", "servicefile", "hostaddr", "passfile", "options", "sslmode", "connect_timeout", "PGSERVICE"} {
		t.Run(key, func(t *testing.T) {
			if _, err := Parse(good+"&"+key+"=evil", "bioagent_funding_test_"); err == nil {
				t.Fatal("override accepted")
			}
		})
	}
}
func TestParseRejectsAmbientPGWithoutNetwork(t *testing.T) {
	cleanEnvironment(t)
	for _, key := range []string{"PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD", "PGSERVICE", "PGSERVICEFILE", "PGPASSFILE", "PGSSLMODE", "PGCONNECT_TIMEOUT", "PGOPTIONS", "PGHOSTADDR", "PGTARGETSESSIONATTRS", "PGUNRECOGNIZED"} {
		t.Run(key, func(t *testing.T) {
			t.Setenv(key, "synthetic")
			if _, err := Parse(good, "bioagent_funding_test_"); err == nil {
				t.Fatal("ambient setting accepted")
			}
		})
	}
}
func TestParseRejectsUnsafeSurfaceWithoutNetwork(t *testing.T) {
	cleanEnvironment(t)
	for _, raw := range []string{"postgres://test:synthetic@remote.invalid:5432/bioagent_funding_test_parse?sslmode=disable", "postgres://test:synthetic@127.0.0.1:5432/production?sslmode=disable", "postgres://test:synthetic@127.0.0.1/bioagent_funding_test_parse?sslmode=disable", "postgres://127.0.0.1:5432/bioagent_funding_test_parse?sslmode=disable", good + "#fragment", good + "&connect_timeout=0", good + "&connect_timeout=61"} {
		if _, err := Parse(raw, "bioagent_funding_test_"); err == nil {
			t.Fatal("unsafe surface accepted")
		}
	}
}
func TestParseAndIdentityRejectDifferentServerWithoutNetwork(t *testing.T) {
	cleanEnvironment(t)
	cfg, err := Parse(good, "bioagent_funding_test_")
	if err != nil {
		t.Fatal(err)
	}
	for _, raw := range []string{"postgres://test:synthetic@localhost:5432/bioagent_funding_test_parse?sslmode=disable", "postgres://test:synthetic@127.0.0.1:5432/bioagent_funding_test_parse?sslmode=disable&host=remote.invalid&database=prod", "postgres://test:synthetic@127.0.0.1:15432/bioagent_funding_test_parse?sslmode=disable&port=5432&database=postgres"} {
		if _, e := Parse(raw, "bioagent_funding_test_"); e == nil {
			t.Fatal("reviewer override accepted")
		}
	}
	if verifyIdentity(cfg, "123", "/owned/pg", "123", "/owned/pg", "127.0.0.1", 5432, "bioagent_funding_test_parse", "test") != nil {
		t.Fatal("exact server refused")
	}
	for _, v := range []struct {
		id, dir, host, db, user string
		port                    uint16
	}{{"456", "/owned/pg", "127.0.0.1", "bioagent_funding_test_parse", "test", 5432}, {"123", "/other/pg", "127.0.0.1", "bioagent_funding_test_parse", "test", 5432}, {"123", "/owned/pg", "192.0.2.1", "bioagent_funding_test_parse", "test", 5432}, {"123", "/owned/pg", "127.0.0.1", "postgres", "test", 5432}, {"123", "/owned/pg", "127.0.0.1", "bioagent_funding_test_parse", "other", 5432}, {"123", "/owned/pg", "127.0.0.1", "bioagent_funding_test_parse", "test", 15432}} {
		if verifyIdentity(cfg, "123", "/owned/pg", v.id, v.dir, v.host, v.port, v.db, v.user) == nil {
			t.Fatal("wrong server accepted")
		}
	}
}
