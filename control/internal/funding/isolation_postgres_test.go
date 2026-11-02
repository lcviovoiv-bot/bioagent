package funding_test

// Real PostgreSQL tests are prepared for a dedicated disposable Tianhe job.
// They never run without explicit isolated-cluster credentials and declaration.
import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/billing"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/db"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/funding"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/hpc"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/jobs"
	"github.com/lcviovoiv-bot/BioGenius/control/internal/testpgconfig"
	"os"
	"strings"
	"testing"
	"time"
)

type environment struct {
	admin, runtime, legacy *pgxpool.Pool
	role, legacyRole       string
}

func nonce() string {
	var b [12]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b[:])
}
func setup(t *testing.T) *environment {
	t.Helper()
	raw := os.Getenv("BIOAGENT_FUNDING_TEST_DATABASE_URL")
	if raw == "" {
		t.Skip("isolated PostgreSQL credentials absent; no transaction evidence")
	}
	if os.Getenv("BIOAGENT_ISOLATED_PG_CLUSTER") != "1" {
		t.Fatal("dedicated disposable cluster declaration required")
	}
	cfg, err := testpgconfig.Parse(raw, "bioagent_funding_test_")
	if err != nil {
		t.Fatal("unsafe isolated test connection")
	}
	ctx := context.Background()
	admin, err := pgxpool.NewWithConfig(ctx, cfg.Copy())
	if err != nil {
		t.Fatal("admin connection unavailable")
	}
	if err = testpgconfig.Verify(ctx, admin, cfg); err != nil {
		admin.Close()
		t.Fatal("isolated server identity mismatch before DDL", err)
	}
	var existing bool
	if admin.QueryRow(ctx, "SELECT to_regclass('public.users') IS NOT NULL").Scan(&existing) != nil || existing {
		t.Fatal("test requires fresh empty database")
	}
	if err = db.Migrate(ctx, admin); err != nil {
		t.Fatal("baseline schema failed")
	}
	if err = funding.Install(ctx, admin); err != nil {
		t.Fatal("explicit isolated install failed", err)
	}
	e := &environment{admin: admin, role: "fi_runtime_" + nonce(), legacyRole: "fi_legacy_" + nonce()}
	// ACL setup below is confined to the explicitly disposable cluster. Production
	// installer does not perform these grants, role changes or credential creation.
	if _, err = admin.Exec(ctx, "REVOKE CREATE ON SCHEMA public FROM PUBLIC"); err != nil {
		t.Fatal(err)
	}
	connect := func(name string) *pgxpool.Pool {
		password := nonce() + nonce()
		ident := pgx.Identifier{name}.Sanitize()
		if _, err = admin.Exec(ctx, fmt.Sprintf("CREATE ROLE %s LOGIN PASSWORD '%s'", ident, password)); err != nil {
			t.Fatal("test role creation failed")
		}
		statements := []string{"GRANT USAGE ON SCHEMA public,bioagent_funding TO " + ident, "GRANT SELECT,INSERT,UPDATE,DELETE ON public.users,public.user_wallets,public.task_bills,public.wallet_ledger,public.jobs,public.plan_confirms TO " + ident, "GRANT SELECT ON bioagent_funding.scopes,bioagent_funding.snapshots,bioagent_funding.snapshot_items TO " + ident, "GRANT SELECT,INSERT,UPDATE ON bioagent_funding.operations TO " + ident, "GRANT EXECUTE ON FUNCTION bioagent_funding.ensure_scope(text) TO " + ident}
		for _, sql := range statements {
			if _, err = admin.Exec(ctx, sql); err != nil {
				t.Fatal("test grant failed")
			}
		}
		cfg := cfg.Copy()
		cfg.ConnConfig.User = name
		cfg.ConnConfig.Password = password
		p, err := pgxpool.NewWithConfig(ctx, cfg)
		if err != nil {
			t.Fatal("runtime pool failed")
		}
		return p
	}
	e.runtime = connect(e.role)
	e.legacy = connect(e.legacyRole)
	t.Setenv("BIOAGENT_FUNDING_WRITER_ROLES", e.role+","+e.legacyRole)
	t.Cleanup(func() { e.runtime.Close(); e.legacy.Close(); admin.Close() }) // disposable DB/cluster is destroyed by the runner, not by application code.
	if err = funding.AssertReady(ctx, e.runtime); err != nil {
		t.Fatal("isolated runtime readiness failed", err)
	}
	return e
}
func (e *environment) account(t *testing.T) string {
	t.Helper()
	ctx := context.Background()
	user := nonce()
	tx, err := e.admin.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "INSERT INTO public.users(id,phone,password_hash) VALUES($1,$2,'synthetic')", user, "test"+user); err != nil {
		t.Fatal(err)
	}
	var state string
	if err = tx.QueryRow(ctx, "SELECT bioagent_funding.ensure_scope($1)", user).Scan(&state); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, "INSERT INTO public.user_wallets(user_id,available,frozen) VALUES($1,0,0)", user); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err = billing.Credit(ctx, e.runtime, user, billing.CreditInput{AmountFen: 10000, IdempotencyKey: "initial-credit"}); err != nil {
		t.Fatal(err)
	}
	return user
}
func TestRealPostgresScopeFenceWritersSnapshotAndRoles(t *testing.T) {
	e := setup(t)
	reviewRoleRegressions(t, e)
	t.Run("implicit_database_owner", func(t *testing.T) { reviewImplicitDatabaseOwner(t, e) })
	ctx := context.Background()
	user := e.account(t)
	fenceID := strings.Repeat("a", 64)
	// Real scoped transaction blocks the operator fence until its financial write commits.
	tx, err := funding.Begin(ctx, e.runtime, user)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = billing.FreezeAmount(ctx, tx, user, "oldest-open", 100); err != nil {
		t.Fatal(err)
	}
	waiting := make(chan error, 1)
	go func() { waiting <- funding.Fence(ctx, e.admin, user, fenceID) }()
	select {
	case err := <-waiting:
		t.Fatalf("fence passed held account lock: %v", err)
	case <-time.After(100 * time.Millisecond):
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err = <-waiting; err != nil {
		t.Fatal(err)
	}
	reject := func(name string, call func() error) {
		t.Helper()
		if err := call(); err == nil {
			t.Fatalf("%s bypassed fence", name)
		}
	}
	reject("freeze", func() error {
		_, err := billing.FreezeForJob(ctx, e.runtime, user, "late", billing.EstimateInput{PipelinePriceFen: 1})
		return err
	})
	reject("credit", func() error {
		_, err := billing.Credit(ctx, e.runtime, user, billing.CreditInput{AmountFen: 1})
		return err
	})
	reject("adjust", func() error { _, err := billing.AdjustAvailable(ctx, e.runtime, user, 1, "test"); return err })
	reject("recharge", func() error { _, err := billing.Recharge(ctx, e.runtime, user, 1); return err })
	reject("settle", func() error { _, err := billing.SettleBill(ctx, e.runtime, user, "oldest-open", 0); return err })
	reject("settle-by-job", func() error { _, err := billing.SettleBillByJob(ctx, e.runtime, "oldest-open", 0); return err })
	reject("forfeit", func() error { _, err := billing.ForfeitBill(ctx, e.runtime, user, "oldest-open", 0); return err })
	reject("forfeit-by-job", func() error { _, err := billing.ForfeitBillByJob(ctx, e.runtime, "oldest-open", 0); return err })
	svc := &jobs.Service{Pool: e.runtime, Adapter: hpc.NewMockAdapter()}
	reject("confirm", func() error {
		_, err := svc.ConfirmPlan(ctx, user, "plan", jobs.ConfirmInput{PipelineID: "test", PipelinePriceFen: 1})
		return err
	})
	reject("create-submit", func() error {
		_, err := svc.CreateAndStart(ctx, user, jobs.CreateInput{PipelineID: "test"})
		return err
	})
	reject("old-direct-wallet", func() error {
		_, err := e.legacy.Exec(ctx, "UPDATE public.user_wallets SET available=available+1 WHERE user_id=$1", user)
		return err
	})
	reject("old-direct-bill", func() error {
		_, err := e.legacy.Exec(ctx, "UPDATE public.task_bills SET status='settled' WHERE user_id=$1", user)
		return err
	})
	reject("old-direct-ledger", func() error {
		_, err := e.legacy.Exec(ctx, "DELETE FROM public.wallet_ledger WHERE user_id=$1", user)
		return err
	})
	reject("truncate", func() error { _, err := e.legacy.Exec(ctx, "TRUNCATE public.wallet_ledger"); return err })
	reject("scope-update", func() error {
		_, err := e.runtime.Exec(ctx, "UPDATE bioagent_funding.scopes SET state='accepting' WHERE user_id=$1", user)
		return err
	})
	reject("owner-readiness", func() error { return funding.AssertRole(ctx, e.admin, "postgres") })
	m, err := funding.Snapshot(ctx, e.admin, user)
	if err != nil {
		t.Fatal(err)
	}
	if !m.Complete || m.NoOpenFunding || !m.HistoricalDrainRequired || m.ProductionAccepted {
		t.Fatal("snapshot promoted unresolved funding")
	}
	other := e.account(t)
	for i := 0; i < 151; i++ {
		if _, err = billing.Credit(ctx, e.runtime, other, billing.CreditInput{AmountFen: 1, IdempotencyKey: fmt.Sprint(i)}); err != nil {
			t.Fatal(err)
		}
	}
	if err = funding.Fence(ctx, e.admin, other, strings.Repeat("b", 64)); err != nil {
		t.Fatal(err)
	}
	full, err := funding.Snapshot(ctx, e.admin, other)
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	cursor := "0"
	for {
		page, err := funding.ReadPage(ctx, e.runtime, other, full.SnapshotID, "ledger", cursor)
		if err != nil {
			t.Fatal(err)
		}
		count += len(page.Items)
		cursor = page.Next
		if page.Done {
			break
		}
	}
	if count != 152 {
		t.Fatalf("snapshot truncated: %d", count)
	}
	if _, err = funding.ReadMetadata(ctx, e.runtime, user, full.SnapshotID); err == nil {
		t.Fatal("cross account snapshot read")
	}
	// Admission is committed before a fence; late result records remain an
	// external obligation, even though post-fence money/job mutations are denied.
	sender := e.account(t)
	op, err := funding.StartOperation(ctx, e.runtime, sender, "job", "submit", map[string]string{"source": "synthetic"})
	if err != nil {
		t.Fatal(err)
	}
	if err = funding.Fence(ctx, e.admin, sender, strings.Repeat("c", 64)); err != nil {
		t.Fatal(err)
	}
	// Distinguish readiness failure from the scope-lock permission regression.
	if err = funding.AssertReady(ctx, e.runtime); err != nil {
		t.Fatalf("pre-observe readiness: %v", err)
	}
	var scopeUpdate bool
	if err = e.runtime.QueryRow(ctx, "SELECT has_table_privilege(current_user,'bioagent_funding.scopes','UPDATE')").Scan(&scopeUpdate); err != nil || scopeUpdate {
		t.Fatal("runtime unexpectedly has scope UPDATE", err)
	}
	var oldState string
	if err = e.runtime.QueryRow(ctx, "SELECT state FROM bioagent_funding.scopes WHERE user_id=$1 FOR UPDATE", sender).Scan(&oldState); err == nil {
		t.Fatal("old scope lock unexpectedly authorized")
	}
	if err = funding.Observe(ctx, e.runtime, sender, op, map[string]string{"externalId": "late"}, false); err != nil {
		t.Fatal(err)
	}
	if err = funding.Observe(ctx, e.runtime, sender, op, map[string]string{"externalId": "duplicate"}, false); err == nil {
		t.Fatal("duplicate observation accepted")
	}
	if _, err = funding.StartOperation(ctx, e.runtime, sender, "job", "submit", nil); err == nil {
		t.Fatal("fenced observation reopened sending")
	}
	if _, err = billing.Credit(ctx, e.runtime, sender, billing.CreditInput{AmountFen: 1, IdempotencyKey: "after-observation"}); err == nil {
		t.Fatal("observation reopened money writer")
	}
	sent, err := funding.Snapshot(ctx, e.admin, sender)
	if err != nil {
		t.Fatal(err)
	}
	if sent.NoOpenFunding {
		t.Fatal("late send disappeared")
	}
}

// Run only inside setup's explicitly disposable cluster. Each privilege change
// rolls back; these tests are prepared, not local/production execution evidence.
func reviewRoleRegressions(t *testing.T, e *environment) {
	ctx := context.Background()
	for _, function := range []string{"scope_guard()", "money_guard()", "immutable_guard()", "operation_guard()", "ensure_scope(text)"} {
		t.Run("authority_owner_"+function, func(t *testing.T) {
			tx, err := e.admin.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback(ctx)
			role := pgx.Identifier{e.legacyRole}.Sanitize()
			if _, err = tx.Exec(ctx, "GRANT "+role+" TO "+pgx.Identifier{e.role}.Sanitize()); err != nil {
				t.Fatal(err)
			}
			if _, err = tx.Exec(ctx, "ALTER FUNCTION bioagent_funding."+function+" OWNER TO "+role); err != nil {
				t.Fatal(err)
			}
			if funding.AssertRole(ctx, tx, e.role) == nil {
				t.Fatal("reachable authority function owner accepted")
			}
		})
	}
	for _, priv := range []string{"pg_execute_server_program", "pg_write_server_files", "pg_read_server_files"} {
		t.Run("transitive_"+priv, func(t *testing.T) {
			tx, err := e.admin.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback(ctx)
			role := pgx.Identifier{e.legacyRole}.Sanitize()
			if _, err = tx.Exec(ctx, "GRANT "+role+" TO "+pgx.Identifier{e.role}.Sanitize()); err != nil {
				t.Fatal(err)
			}
			if _, err = tx.Exec(ctx, "GRANT "+priv+" TO "+role); err != nil {
				t.Fatal(err)
			}
			if funding.AssertRole(ctx, tx, e.role) == nil {
				t.Fatal("reachable server capability accepted")
			}
		})
	}
}

func reviewImplicitDatabaseOwner(t *testing.T, e *environment) {
	t.Helper()
	ctx := context.Background()
	tx, err := e.admin.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	var database, installer string
	if err = tx.QueryRow(ctx, "SELECT current_database(),current_user").Scan(&database, &installer); err != nil {
		t.Fatal(err)
	}
	// All ownership changes below roll back in the explicitly disposable test DB.
	// Keep schemas/tables installer-owned to isolate the implicit function authority.
	for _, schema := range []string{"public", "bioagent_funding"} {
		if _, err = tx.Exec(ctx, "ALTER SCHEMA "+pgx.Identifier{schema}.Sanitize()+" OWNER TO "+pgx.Identifier{installer}.Sanitize()); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = tx.Exec(ctx, "ALTER DATABASE "+pgx.Identifier{database}.Sanitize()+" OWNER TO "+pgx.Identifier{e.role}.Sanitize()); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, "ALTER FUNCTION bioagent_funding.money_guard() OWNER TO pg_database_owner"); err != nil {
		t.Fatal(err)
	}
	var implicit, direct, installerOwned bool
	if err = tx.QueryRow(ctx, `SELECT pg_has_role($1,'pg_database_owner','MEMBER'),
 EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member JOIN pg_roles g ON g.oid=m.roleid WHERE r.rolname=$1 AND g.rolname='pg_database_owner'),
 NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner WHERE n.nspname IN ('public','bioagent_funding') AND c.relkind IN ('r','p') AND r.rolname<>$2)`, e.role, installer).Scan(&implicit, &direct, &installerOwned); err != nil {
		t.Fatal(err)
	}
	if !implicit || direct || !installerOwned {
		t.Fatal("implicit-owner regression fixture invalid")
	}
	if funding.AssertRole(ctx, tx, e.role) == nil {
		t.Fatal("implicit pg_database_owner function authority accepted")
	}
}
