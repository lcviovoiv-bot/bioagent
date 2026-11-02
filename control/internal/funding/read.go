package funding

import (
	"context"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"strconv"
)

type Page struct {
	SnapshotID string            `json:"snapshotId"`
	Section    string            `json:"section"`
	After      string            `json:"after"`
	Next       string            `json:"next"`
	Done       bool              `json:"done"`
	Items      []json.RawMessage `json:"items"`
}

func ReadMetadata(c context.Context, p *pgxpool.Pool, user, id string) (json.RawMessage, error) {
	if p == nil || !hex64.MatchString(id) {
		return nil, ErrNotReady
	}
	if err := AssertReady(c, p); err != nil {
		return nil, err
	}
	var raw string
	err := p.QueryRow(c, `SELECT s.metadata_json FROM bioagent_funding.snapshots s JOIN bioagent_funding.scopes f ON f.user_id=s.user_id AND f.fence_id=s.fence_id WHERE s.snapshot_id=$1 AND s.user_id=$2 AND f.state='fenced'`, id, user).Scan(&raw)
	if err != nil {
		return nil, ErrNotReady
	}
	return json.RawMessage(raw), nil
}
func ReadPage(c context.Context, p *pgxpool.Pool, user, id, section, after string) (*Page, error) {
	if _, err := ReadMetadata(c, p, user, id); err != nil {
		return nil, err
	}
	allowed := map[string]bool{"identity": true, "wallets": true, "bills": true, "ledger": true, "jobs": true, "confirms": true, "operations": true, "neverSent": true}
	if !allowed[section] {
		return nil, ErrNotReady
	}
	n, err := strconv.ParseInt(after, 10, 64)
	if err != nil || n < 0 {
		return nil, ErrNotReady
	}
	rows, err := p.Query(c, `SELECT ordinal,payload FROM bioagent_funding.snapshot_items WHERE snapshot_id=$1 AND section=$2 AND ordinal>$3 ORDER BY ordinal LIMIT 101`, id, section, n)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := &Page{SnapshotID: id, Section: section, After: after, Next: after, Done: true, Items: []json.RawMessage{}}
	for rows.Next() {
		var ordinal int64
		var payload string
		if err := rows.Scan(&ordinal, &payload); err != nil {
			return nil, err
		}
		if len(result.Items) == 100 {
			result.Done = false
			break
		}
		result.Items = append(result.Items, json.RawMessage(payload))
		result.Next = strconv.FormatInt(ordinal, 10)
	}
	return result, rows.Err()
}
