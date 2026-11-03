package funding

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"math/big"
	"strconv"
	"strings"
)

type Section struct {
	Name   string `json:"name"`
	Count  string `json:"count"`
	Digest string `json:"sha256"`
}
type Metadata struct {
	Protocol                string    `json:"protocol"`
	SnapshotID              string    `json:"snapshotId"`
	UserID                  string    `json:"userId"`
	FenceID                 string    `json:"fenceId"`
	DatabaseSnapshot        string    `json:"databaseSnapshot"`
	Sections                []Section `json:"sections"`
	Discrepancies           []string  `json:"discrepancies"`
	Complete                bool      `json:"complete"`
	LedgerConsistent        bool      `json:"ledgerConsistent"`
	NoOpenFunding           bool      `json:"noOpenFunding"`
	HistoricalDrainRequired bool      `json:"historicalDrainRequired"`
	BalanceOriginVerified   bool      `json:"balanceOriginVerified"`
	ProductionAccepted      bool      `json:"productionAccepted"`
}

// Convert every JSON numeric token to its exact decimal string, recursively.
// No float64 decoding, int64 summation overflow, or implicit JS rounding.
func decimalJSON(raw string) (string, map[string]any, error) {
	var value map[string]any
	d := json.NewDecoder(strings.NewReader(raw))
	d.UseNumber()
	if err := d.Decode(&value); err != nil {
		return "", nil, err
	}
	var convert func(any) any
	convert = func(v any) any {
		switch x := v.(type) {
		case json.Number:
			return x.String()
		case map[string]any:
			for k, y := range x {
				x[k] = convert(y)
			}
			return x
		case []any:
			for i := range x {
				x[i] = convert(x[i])
			}
			return x
		default:
			return x
		}
	}
	convert(value)
	b, err := json.Marshal(value)
	return string(b), value, err
}
func number(row map[string]any, key string) (*big.Int, error) {
	s, ok := row[key].(string)
	if !ok {
		return nil, ErrNotReady
	}
	n, ok := new(big.Int).SetString(s, 10)
	if !ok {
		return nil, ErrNotReady
	}
	return n, nil
}

type materialized struct {
	section string
	ordinal int64
	payload string
	value   map[string]any
}

// Snapshot is an explicit operator operation after Fence's separate commit.
// Runtime HTTP only reads this immutable materialization, never mutable pages.
func Snapshot(c context.Context, p *pgxpool.Pool, user string) (*Metadata, error) {
	tx, err := p.BeginTx(c, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(c)
	// Fail rather than silently materialize a row-security-filtered history.
	if _, err = tx.Exec(c, "SET LOCAL row_security = off"); err != nil {
		return nil, err
	}
	if err = AssertSchema(c, tx); err != nil {
		return nil, err
	}
	if err = assertWriters(c, tx); err != nil {
		return nil, err
	}
	var state, fence string
	if tx.QueryRow(c, "SELECT state,fence_id FROM bioagent_funding.scopes WHERE user_id=$1 FOR UPDATE", user).Scan(&state, &fence) != nil || state != "fenced" {
		return nil, ErrNotReady
	}
	id, err := randomID()
	if err != nil {
		return nil, err
	}
	m := &Metadata{Protocol: "go-funding-snapshot-v1", SnapshotID: id, UserID: user, FenceID: fence, Complete: true, HistoricalDrainRequired: true, Discrepancies: []string{}}
	if err = tx.QueryRow(c, "SELECT pg_catalog.pg_current_snapshot()::text").Scan(&m.DatabaseSnapshot); err != nil {
		return nil, err
	}
	queries := []struct{ name, sql string }{
		{"identity", `SELECT json_build_object('id',id,'phone',phone)::text FROM public.users WHERE id=$1 ORDER BY id`},
		{"wallets", `SELECT row_to_json(t)::text FROM public.user_wallets t WHERE user_id=$1 ORDER BY user_id`},
		{"bills", `SELECT row_to_json(t)::text FROM public.task_bills t WHERE user_id=$1 ORDER BY id`},
		{"ledger", `SELECT row_to_json(t)::text FROM public.wallet_ledger t WHERE user_id=$1 ORDER BY created_at,id`},
		{"jobs", `SELECT row_to_json(t)::text FROM public.jobs t WHERE user_id=$1 ORDER BY id`},
		{"confirms", `SELECT row_to_json(t)::text FROM public.plan_confirms t WHERE user_id=$1 ORDER BY plan_id`},
		{"neverSent", `SELECT (pg_catalog.to_jsonb(p)||pg_catalog.jsonb_build_object('current_scope_generation',s.generation,'backing_clear',
   j.user_id=p.user_id AND p.job_json=pg_catalog.to_jsonb(j)
   AND NOT EXISTS(SELECT 1 FROM public.task_bills b WHERE b.job_id=p.job_id)
   AND NOT EXISTS(SELECT 1 FROM bioagent_funding.operations o WHERE o.job_id=p.job_id)
   AND NOT EXISTS(SELECT 1 FROM public.wallet_ledger l WHERE l.ref_id=p.job_id OR l.ref_id IN (SELECT b.id FROM public.task_bills b WHERE b.job_id=p.job_id))))::text
   FROM bioagent_funding.never_sent_jobs p JOIN bioagent_funding.scopes s ON s.user_id=p.user_id
   JOIN public.jobs j ON j.id=p.job_id WHERE p.user_id=$1 ORDER BY p.job_id`},
		{"operations", `SELECT row_to_json(t)::text FROM bioagent_funding.operations t WHERE user_id=$1 ORDER BY operation_id`},
	}
	items := []materialized{}
	for _, q := range queries {
		rows, err := tx.Query(c, q.sql, user)
		if err != nil {
			return nil, err
		}
		h := sha256.New()
		fmt.Fprintf(h, "bioagent-funding-section-v1\n%s\n", q.name)
		var count int64
		for rows.Next() {
			if count == int64(^uint64(0)>>1) {
				rows.Close()
				return nil, ErrNotReady
			}
			count++
			var raw string
			if err = rows.Scan(&raw); err != nil {
				rows.Close()
				return nil, err
			}
			payload, v, e := decimalJSON(raw)
			if e != nil {
				rows.Close()
				return nil, e
			}
			fmt.Fprintf(h, "%d:%s\n", len([]byte(payload)), payload)
			items = append(items, materialized{q.name, count, payload, v})
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return nil, err
		}
		m.Sections = append(m.Sections, Section{q.name, strconv.FormatInt(count, 10), hex.EncodeToString(h.Sum(nil))})
	}
	validateSnapshot(m, items)
	metadata, err := json.Marshal(m)
	if err != nil {
		return nil, err
	}
	if _, err = tx.Exec(c, "INSERT INTO bioagent_funding.snapshots(snapshot_id,user_id,fence_id,metadata_json) VALUES($1,$2,$3,$4)", id, user, fence, string(metadata)); err != nil {
		return nil, err
	}
	for _, item := range items {
		if _, err = tx.Exec(c, "INSERT INTO bioagent_funding.snapshot_items VALUES($1,$2,$3,$4)", id, item.section, item.ordinal, item.payload); err != nil {
			return nil, err
		}
	}
	if err = tx.Commit(c); err != nil {
		return nil, err
	}
	return m, nil
}

func validateSnapshot(m *Metadata, items []materialized) {
	bills := map[string]map[string]any{}
	jobs := map[string]map[string]any{}
	freezes := map[string][]map[string]any{}
	closes := map[string][]map[string]any{}
	outstanding := new(big.Int)
	ledgerNet := new(big.Int)
	var wallet map[string]any
	walletCount := 0
	open := false
	issue := func(s string) { m.Discrepancies = append(m.Discrepancies, s) }
	for _, item := range items {
		r := item.value
		switch item.section {
		case "wallets":
			wallet = r
			walletCount++
		case "bills":
			id, _ := r["id"].(string)
			bills[id] = r
		case "jobs":
			id, _ := r["id"].(string)
			jobs[id] = r
			if r["status"] != "completed" && r["status"] != "failed" && r["status"] != "cancelled" && r["status"] != "paused_forfeit" {
				open = true
			}
		case "confirms":
			if r["status"] != "confirmed" {
				open = true
				issue("unresolved_plan_confirm")
			}
			if r["job_id"] == nil || r["bill_id"] == nil {
				issue("confirm_binding_missing")
			}
		case "operations":
			if r["state"] != "observed" {
				open = true
			}
			if r["kind"] == "submit" {
				open = true
				issue("external_submit_requires_independent_terminal_reconciliation")
			}
		case "ledger":
			n, e := number(r, "amount")
			if e != nil {
				issue("ledger_amount_invalid")
				continue
			}
			ref, _ := r["ref_id"].(string)
			switch r["kind"] {
			case "freeze":
				freezes[ref] = append(freezes[ref], r)
			case "settle", "forfeit":
				closes[ref] = append(closes[ref], r)
				ledgerNet.Sub(ledgerNet, n)
			case "recharge", "ops_adjust":
				ledgerNet.Add(ledgerNet, n)
			default:
				issue("unknown_ledger_kind")
			}
		}
	}
	for id, b := range bills {
		n, e := number(b, "frozen_fen")
		if e != nil || n.Sign() < 0 {
			issue("bill_amount_invalid")
			continue
		}
		f := freezes[id]
		if len(f) != 1 {
			issue("freeze_lineage_count_mismatch")
		} else {
			fn, fe := number(f[0], "amount")
			if fe != nil || fn.Cmp(n) != 0 {
				issue("freeze_lineage_amount_mismatch")
			}
		}
		if b["status"] == "running" {
			open = true
			outstanding.Add(outstanding, n)
			if len(closes[id]) != 0 {
				issue("running_bill_has_close")
			}
		} else if b["status"] == "settled" || b["status"] == "forfeit" {
			actual, ae := number(b, "actual_fen")
			close := closes[id]
			if ae != nil || actual.Sign() < 0 || actual.Cmp(n) > 0 || len(close) != 1 {
				issue("close_lineage_invalid")
			} else {
				expectedKind := "settle"
				if b["status"] == "forfeit" {
					expectedKind = "forfeit"
				}
				if close[0]["kind"] != expectedKind {
					issue("close_kind_status_mismatch")
				}
				cn, ce := number(close[0], "amount")
				if ce != nil || cn.Cmp(actual) != 0 {
					issue("close_amount_mismatch")
				}
			}
		} else {
			open = true
			issue("unknown_bill_status")
		}
		job, _ := b["job_id"].(string)
		if j, ok := jobs[job]; !ok {
			issue("bill_has_no_control_job_mapping")
		} else if j["bill_id"] != id {
			issue("job_bill_binding_mismatch")
		}
	}
	for ref := range freezes {
		if _, ok := bills[ref]; !ok {
			issue("orphan_freeze_ledger")
		}
	}
	validNeverSent := validateNeverSent(m, items, jobs, issue)
	for _, item := range items {
		r := item.value
		if item.section == "jobs" {
			id, _ := r["id"].(string)
			billID, _ := r["bill_id"].(string)
			if b, ok := bills[billID]; (!ok || b["job_id"] != id) && !validNeverSent[id] {
				issue("job_has_missing_or_foreign_bill")
			}
		}
		if item.section == "confirms" {
			jobID, _ := r["job_id"].(string)
			billID, _ := r["bill_id"].(string)
			j, jok := jobs[jobID]
			b, bok := bills[billID]
			if !jok || !bok || j["bill_id"] != billID || b["job_id"] != jobID || j["plan_id"] != r["plan_id"] {
				issue("confirm_job_bill_lineage_mismatch")
			}
		}
	}
	for ref := range closes {
		if _, ok := bills[ref]; !ok {
			issue("orphan_close_ledger")
		}
	}
	if walletCount != 1 {
		issue("wallet_missing_or_ambiguous")
	} else {
		frozen, e := number(wallet, "frozen")
		available, e2 := number(wallet, "available")
		if e != nil || e2 != nil || frozen.Sign() < 0 || available.Sign() < 0 {
			issue("wallet_amount_invalid")
		} else {
			if frozen.Cmp(outstanding) != 0 {
				issue("frozen_balance_not_conserved")
			}
			// Initial grants/seeded balances without ledger provenance are discrepancies,
			// never implicitly credited to a replacement local wallet.
			total := new(big.Int).Add(available, frozen)
			if total.Cmp(ledgerNet) != 0 {
				issue("opening_balance_or_ledger_net_unproven")
			}
		}
	}
	validateLedgerTransitions(items, bills, wallet, issue)
	m.LedgerConsistent = len(m.Discrepancies) == 0
	m.NoOpenFunding = !open && m.LedgerConsistent
}
