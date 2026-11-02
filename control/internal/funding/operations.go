package funding

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
)

func randomID() (string, error) {
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}
func Admit(c context.Context, t *Tx, user, job, kind string, request any) (string, error) {
	if err := t.Require(user); err != nil {
		return "", err
	}
	raw, err := json.Marshal(request)
	if err != nil {
		return "", err
	}
	hash := sha256.Sum256(raw)
	id, err := randomID()
	if err != nil {
		return "", err
	}
	_, err = t.Exec(c, `INSERT INTO bioagent_funding.operations(operation_id,user_id,job_id,kind,request_digest,state) VALUES($1,$2,$3,$4,$5,'sending')`, id, user, job, kind, hex.EncodeToString(hash[:]))
	return id, err
}
func StartOperation(c context.Context, p *pgxpool.Pool, user, job, kind string, request any) (string, error) {
	t, err := Begin(c, p, user)
	if err != nil {
		return "", err
	}
	defer t.Rollback(c)
	id, err := Admit(c, t, user, job, kind, request)
	if err != nil {
		return "", err
	}
	return id, t.Commit(c)
}

// A result may arrive after the irreversible fence. Record it under the same
// account lock without changing money, job authority or replaying the send.
// observed is NOT a cleanup certificate; all historical drain stays unproven.
func Observe(c context.Context, p *pgxpool.Pool, user, id string, result any, unknown bool) error {
	raw, err := json.Marshal(result)
	if err != nil {
		return err
	}
	if len(raw) > 65536 {
		return ErrNotReady
	}
	tx, err := p.Begin(c)
	if err != nil {
		return err
	}
	defer tx.Rollback(c)
	if err := AssertReady(c, tx); err != nil {
		return fmt.Errorf("observe readiness: %w", err)
	}
	// Runtime has no scopes UPDATE privilege. The audited definer locks the
	// same account row and returns fenced without granting any money authority.
	var state string
	if tx.QueryRow(c, "SELECT bioagent_funding.ensure_scope($1)", user).Scan(&state) != nil {
		return fmt.Errorf("observe scope lock: %w", ErrNotReady)
	}
	if state != "accepting" && state != "fenced" {
		return ErrNotReady
	}
	status := "observed"
	if unknown {
		status = "unknown"
	}
	tag, err := tx.Exec(c, `UPDATE bioagent_funding.operations SET state=$3,result_json=$4,observed_at=clock_timestamp() WHERE operation_id=$1 AND user_id=$2 AND state='sending'`, id, user, status, string(raw))
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return ErrNotReady
	}
	return tx.Commit(c)
}
