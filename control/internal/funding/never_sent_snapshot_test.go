package funding

import (
	"encoding/json"
	"strings"
	"testing"
)

func neverSentFixture() ([]materialized, *Metadata) {
	id := "fi_never_" + strings.Repeat("a", 32)
	j := rows("jobs", `{"id":"`+id+`","user_id":"u","pipeline_id":"p","adapter":"mock","status":"failed","cpus":1,"mem_mb":512,"time_sec":1,"pipeline_price_fen":100,"token_estimate_fen":0,"bill_id":null,"external_id":"","started_at":null,"ended_at":"2026-11-02T00:00:02Z","created_at":"2026-11-02T00:00:02Z","updated_at":"2026-11-02T00:00:02Z","error":"insufficient_balance"}`)
	_, req, _ := proofNeed(j.value)
	raw, _ := json.Marshal(j.value)
	var copyJob map[string]any
	json.Unmarshal(raw, &copyJob)
	p := materialized{section: "neverSent", value: map[string]any{"job_id": id, "user_id": "u", "protocol": "1", "scope_generation": "1", "current_scope_generation": "1", "reason": "insufficient_balance", "request_json": req, "job_json": copyJob, "required_fen": "131", "available_fen": "100", "frozen_fen": "0", "created_at": "2026-11-02T00:00:02Z", "backing_clear": true}}
	return []materialized{rows("wallets", `{"available":100,"frozen":0}`), rows("ledger", `{"id":"credit","created_at":"2026-11-02T00:00:01Z","kind":"recharge","amount":100,"balance_available":100,"balance_frozen":0}`), j, p}, &Metadata{UserID: "u", HistoricalDrainRequired: true}
}
func TestNeverSentExactProofSnapshot(t *testing.T) {
	items, m := neverSentFixture()
	validateSnapshot(m, items)
	if !m.LedgerConsistent || !m.NoOpenFunding || !m.HistoricalDrainRequired || m.ProductionAccepted {
		t.Fatalf("%+v", m)
	}
}
func TestNeverSentMissingForgedAndConflictingProofs(t *testing.T) {
	for _, name := range []string{"missing", "wrong_owner", "wrong_generation", "request", "job", "need", "balance", "backing", "duplicate", "admission", "ledger", "bill", "historical_id"} {
		t.Run(name, func(t *testing.T) {
			items, m := neverSentFixture()
			p := items[3].value
			id := items[2].value["id"].(string)
			switch name {
			case "missing":
				items = items[:3]
			case "wrong_owner":
				p["user_id"] = "other"
			case "wrong_generation":
				p["scope_generation"] = "2"
			case "request":
				p["request_json"].(map[string]any)["cpus"] = "2"
			case "job":
				items[2].value["external_id"] = "unknown"
			case "need":
				p["required_fen"] = "999999"
			case "balance":
				p["available_fen"] = "131"
			case "backing":
				p["backing_clear"] = false
			case "duplicate":
				items = append(items, items[3])
			case "admission":
				items = append(items, rows("operations", `{"job_id":"`+id+`","kind":"poll","state":"observed"}`))
			case "ledger":
				items = append(items, rows("ledger", `{"id":"bad","created_at":"2026-11-02T00:00:03Z","kind":"recharge","ref_id":"`+id+`","amount":0,"balance_available":100,"balance_frozen":0}`))
			case "bill":
				items = append(items, rows("bills", `{"id":"bad","job_id":"`+id+`","status":"running","frozen_fen":0}`))
			case "historical_id":
				items[2].value["id"] = "old"
				p["job_id"] = "old"
			}
			validateSnapshot(m, items)
			if m.LedgerConsistent || m.NoOpenFunding {
				t.Fatal("unbacked never-send accepted")
			}
		})
	}
}
