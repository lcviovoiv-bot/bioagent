package funding

import (
	"context"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"regexp"
)

var hex64 = regexp.MustCompile(`^[0-9a-f]{64}$`)

// Install is called only by the explicit funding-admin operator command. It
// grants no runtime privileges, changes no credentials, and never fences users.
func Install(c context.Context, p *pgxpool.Pool) error {
	tx, err := p.Begin(c)
	if err != nil {
		return err
	}
	defer tx.Rollback(c)
	if _, err = tx.Exec(c, `LOCK TABLE public.users,public.user_wallets,public.task_bills,public.wallet_ledger,public.jobs,public.plan_confirms IN SHARE ROW EXCLUSIVE MODE`); err != nil {
		return err
	}
	if _, err = tx.Exec(c, SchemaSQL); err != nil {
		return err
	}
	if _, err = tx.Exec(c, `INSERT INTO bioagent_funding.scopes(user_id,state) SELECT id,'accepting' FROM public.users ORDER BY id`); err != nil {
		return err
	}
	return tx.Commit(c)
}
func assertWriters(c context.Context, q Reader) error {
	roles, err := configuredRoles()
	if err != nil {
		return err
	}
	for _, r := range roles {
		if err := AssertRole(c, q, r); err != nil {
			return err
		}
	}
	return nil
}

// Fence ACK covers controlled database writers only, never historical sends.
func Fence(c context.Context, p *pgxpool.Pool, user, id string) error {
	if user == "" || !hex64.MatchString(id) {
		return ErrNotReady
	}
	tx, err := p.BeginTx(c, pgx.TxOptions{IsoLevel: pgx.Serializable})
	if err != nil {
		return err
	}
	defer tx.Rollback(c)
	if err = AssertSchema(c, tx); err != nil {
		return err
	}
	if err = assertWriters(c, tx); err != nil {
		return err
	}
	var state string
	if tx.QueryRow(c, "SELECT bioagent_funding.ensure_scope($1)", user).Scan(&state) != nil {
		return ErrNotReady
	}
	if state == "fenced" {
		var previous string
		if tx.QueryRow(c, "SELECT fence_id FROM bioagent_funding.scopes WHERE user_id=$1", user).Scan(&previous) != nil || previous != id {
			return ErrNotReady
		}
		return tx.Commit(c)
	}
	if state != "accepting" {
		return ErrNotReady
	}
	if _, err = tx.Exec(c, "UPDATE bioagent_funding.scopes SET state='fenced',fence_id=$2,fenced_at=clock_timestamp() WHERE user_id=$1", user, id); err != nil {
		return err
	}
	return tx.Commit(c)
}
