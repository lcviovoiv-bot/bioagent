// Package funding owns account serialization, never production activation.
package funding

import (
	"context"
	_ "embed"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"strings"
)

//go:embed schema.sql
var SchemaSQL string
var ErrNotReady = errors.New("funding_isolation_not_ready")
var ErrFenced = errors.New("funding_account_fenced")

// Tx is a capability tied to one locked account, not an arbitrary pgx pool.
type Tx struct {
	tx     pgx.Tx
	user   string
	active bool
}

func (t *Tx) Require(user string) error {
	if t == nil || !t.active || t.user != user {
		return ErrNotReady
	}
	return nil
}
func (t *Tx) Exec(c context.Context, s string, a ...any) (pgconn.CommandTag, error) {
	if err := t.Require(t.user); err != nil {
		return pgconn.CommandTag{}, err
	}
	return t.tx.Exec(c, s, a...)
}
func (t *Tx) QueryRow(c context.Context, s string, a ...any) pgx.Row {
	return t.tx.QueryRow(c, s, a...)
}
func (t *Tx) Commit(c context.Context) error {
	if err := t.Require(t.user); err != nil {
		return err
	}
	t.active = false
	return t.tx.Commit(c)
}
func (t *Tx) Rollback(c context.Context) error { t.active = false; return t.tx.Rollback(c) }

// LockNewAccount is only for an existing transaction which has just inserted
// the users row. ensure_scope locks that row before first scope creation.
func LockNewAccount(c context.Context, tx pgx.Tx, user string) (*Tx, error) {
	if err := AssertReady(c, tx); err != nil {
		return nil, err
	}
	return lock(c, tx, user)
}
func lock(c context.Context, tx pgx.Tx, user string) (*Tx, error) {
	var state string
	if err := tx.QueryRow(c, "SELECT bioagent_funding.ensure_scope($1)", user).Scan(&state); err != nil {
		return nil, ErrNotReady
	}
	if state != "accepting" {
		return nil, ErrFenced
	}
	return &Tx{tx: tx, user: user, active: true}, nil
}
func Begin(c context.Context, p *pgxpool.Pool, user string) (*Tx, error) {
	if p == nil {
		return nil, ErrNotReady
	}
	tx, err := p.Begin(c)
	if err != nil {
		return nil, err
	}
	if err = AssertReady(c, tx); err != nil {
		tx.Rollback(c)
		return nil, err
	}
	result, err := lock(c, tx, user)
	if err != nil {
		tx.Rollback(c)
	}
	return result, err
}

type Reader interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

// Roles are server-owned deployment inventory. Missing inventory is unknown,
// not evidence that no historical role could bypass the backstop.
func configuredRoles() ([]string, error) {
	raw := os.Getenv("BIOAGENT_FUNDING_WRITER_ROLES")
	if strings.TrimSpace(raw) == "" {
		return nil, ErrNotReady
	}
	roles := strings.Split(raw, ",")
	for i := range roles {
		roles[i] = strings.TrimSpace(roles[i])
		if roles[i] == "" {
			return nil, ErrNotReady
		}
	}
	return roles, nil
}

func AssertReady(c context.Context, q Reader) error {
	if err := AssertSchema(c, q); err != nil {
		return err
	}
	roles, err := configuredRoles()
	if err != nil {
		return err
	}
	var current, session string
	if q.QueryRow(c, "SELECT current_user,session_user").Scan(&current, &session) != nil || current != session {
		return ErrNotReady
	}
	found := false
	for _, role := range roles {
		if role == current {
			found = true
		}
		if err := AssertRole(c, q, role); err != nil {
			return err
		}
	}
	if !found {
		return ErrNotReady
	}
	return nil
}

// Conservative transitive membership check: even membership not currently
// inherited can allow SET ROLE, so any reachable privileged identity denies.
func AssertRole(c context.Context, q Reader, role string) error {
	var safe bool
	err := q.QueryRow(c, `WITH RECURSIVE reachable(oid) AS (
 SELECT oid FROM pg_catalog.pg_roles WHERE rolname=$1
 UNION SELECT m.roleid FROM pg_catalog.pg_auth_members m JOIN reachable r ON m.member=r.oid
 ) SELECT EXISTS(SELECT 1 FROM reachable) AND NOT EXISTS(
 SELECT 1 FROM reachable r JOIN pg_catalog.pg_roles p ON p.oid=r.oid
 WHERE p.rolsuper OR p.rolcreaterole OR p.rolcreatedb OR p.rolreplication OR p.rolbypassrls
 -- Database owners implicitly hold pg_database_owner, outside pg_auth_members.
 OR EXISTS(SELECT 1 FROM pg_catalog.pg_database d WHERE d.datname=pg_catalog.current_database() AND d.datdba=p.oid)
 OR p.rolname IN ('pg_execute_server_program','pg_write_server_files','pg_read_server_files')
 OR EXISTS(SELECT 1 FROM pg_catalog.pg_proc f JOIN pg_catalog.pg_namespace n ON n.oid=f.pronamespace
   WHERE f.proowner=p.oid AND n.nspname IN ('public','bioagent_funding'))
 OR EXISTS(SELECT 1 FROM pg_catalog.pg_settings s WHERE s.context IN ('superuser','superuser-backend','postmaster','sighup')
   AND (pg_catalog.has_parameter_privilege(p.oid,s.name,'SET') OR pg_catalog.has_parameter_privilege(p.oid,s.name,'ALTER SYSTEM')))
 OR EXISTS(SELECT 1 FROM pg_catalog.pg_proc f JOIN pg_catalog.pg_namespace n ON n.oid=f.pronamespace
   WHERE n.nspname='pg_catalog' AND f.proname IN ('pg_read_file','pg_read_binary_file','pg_ls_dir','pg_stat_file','pg_file_write','pg_file_rename','pg_file_unlink','lo_import','lo_export')
   AND pg_catalog.has_function_privilege(p.oid,f.oid,'EXECUTE'))
 OR EXISTS(SELECT 1 FROM pg_catalog.pg_class t JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
   WHERE t.relowner=p.oid AND n.nspname IN ('public','bioagent_funding'))
 OR EXISTS(SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspowner=p.oid AND n.nspname IN ('public','bioagent_funding'))
 OR pg_catalog.has_schema_privilege(p.oid,'public','CREATE')
 OR pg_catalog.has_schema_privilege(p.oid,'bioagent_funding','CREATE')
 OR pg_catalog.has_parameter_privilege(p.oid,'session_replication_role','SET')
 OR EXISTS(SELECT 1 FROM pg_catalog.pg_proc f JOIN pg_catalog.pg_namespace n ON n.oid=f.pronamespace
   WHERE f.prosecdef AND n.nspname NOT IN ('pg_catalog','information_schema')
   AND NOT(n.nspname='bioagent_funding' AND f.proname IN ('ensure_scope','scope_guard','money_guard','immutable_guard','operation_guard','validate_job_reference','create_insufficient_job'))
   AND pg_catalog.has_function_privilege(p.oid,f.oid,'EXECUTE'))
 OR EXISTS(SELECT 1 FROM pg_catalog.pg_class t JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
   WHERE t.relkind IN ('r','p') AND n.nspname IN ('public','bioagent_funding') AND pg_catalog.has_table_privilege(p.oid,t.oid,'TRUNCATE'))
 OR pg_catalog.has_table_privilege(p.oid,'bioagent_funding.never_sent_jobs','INSERT,UPDATE,DELETE')
 OR pg_catalog.has_table_privilege(p.oid,'bioagent_funding.scopes','INSERT,UPDATE,DELETE')
 OR pg_catalog.has_table_privilege(p.oid,'bioagent_funding.snapshots','INSERT,UPDATE,DELETE')
 OR pg_catalog.has_table_privilege(p.oid,'bioagent_funding.snapshot_items','INSERT,UPDATE,DELETE')
 )`, role).Scan(&safe)
	if err != nil || !safe {
		return ErrNotReady
	}
	return nil
}
