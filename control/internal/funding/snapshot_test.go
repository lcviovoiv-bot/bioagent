package funding

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestDecimalWireNeverRounds(t *testing.T) {
	raw, v, err := decimalJSON(`{"amount":9223372036854775807,"nested":[9007199254740993],"ok":true}`)
	if err != nil {
		t.Fatal(err)
	}
	if v["amount"] != "9223372036854775807" || !strings.Contains(raw, `"9007199254740993"`) {
		t.Fatal("monetary precision lost")
	}
}
func TestMissingCapabilityCannotWrite(t *testing.T) {
	var tx *Tx
	if tx.Require("user") == nil {
		t.Fatal("nil capability accepted")
	}
	if (&Tx{user: "a", active: true}).Require("b") == nil {
		t.Fatal("foreign account accepted")
	}
	if _, err := Begin(context.Background(), nil, "a"); err == nil {
		t.Fatal("missing DB accepted")
	}
}
func rows(section, raw string) materialized {
	_, v, err := decimalJSON(raw)
	if err != nil {
		panic(err)
	}
	return materialized{section: section, value: v}
}
func TestSnapshotUnexplainedOpeningBalanceBlocked(t *testing.T) {
	m := &Metadata{}
	validateSnapshot(m, []materialized{rows("wallets", `{"available":5000,"frozen":0}`)})
	if m.LedgerConsistent || m.NoOpenFunding {
		t.Fatal("unexplained grant accepted")
	}
}
func TestSnapshotOldestFreezeCannotDisappearBehindRecentCredits(t *testing.T) {
	items := []materialized{rows("wallets", `{"available":151,"frozen":10}`), rows("bills", `{"id":"old","job_id":"missing","status":"running","frozen_fen":10}`), rows("ledger", `{"kind":"freeze","ref_id":"old","amount":10}`)}
	for i := 0; i < 151; i++ {
		items = append(items, rows("ledger", `{"kind":"recharge","amount":1}`))
	}
	m := &Metadata{}
	validateSnapshot(m, items)
	if m.NoOpenFunding || len(m.Discrepancies) == 0 {
		t.Fatal("old open obligation hidden")
	}
}
func TestSnapshotUnknownSendingNeverMeansZeroEffects(t *testing.T) {
	m := &Metadata{}
	validateSnapshot(m, []materialized{rows("wallets", `{"available":0,"frozen":0}`), rows("operations", `{"kind":"submit","state":"observed"}`)})
	if m.NoOpenFunding {
		t.Fatal("observed submit treated as cleanup")
	}
}
func TestSnapshotSumsBeyondInt64WithoutOverflow(t *testing.T) {
	m := &Metadata{}
	validateSnapshot(m, []materialized{rows("wallets", `{"available":0,"frozen":0}`), rows("ledger", `{"kind":"recharge","amount":9223372036854775807}`), rows("ledger", `{"kind":"recharge","amount":9223372036854775807}`)})
	if m.LedgerConsistent {
		t.Fatal("overflow erased mismatch")
	}
}
func TestSchemaBodiesAndNoHTTPFence(t *testing.T) {
	if len(bodies.FindAllStringSubmatch(SchemaSQL, -1)) != 7 {
		t.Fatal("function manifest incomplete")
	}
	if !strings.Contains(SchemaSQL, "ENABLE ALWAYS TRIGGER funding_money_guard") {
		t.Fatal("backstop missing")
	}
	m := Metadata{Complete: true, HistoricalDrainRequired: true}
	b, _ := json.Marshal(m)
	if !strings.Contains(string(b), `"productionAccepted":false`) {
		t.Fatal("implicit activation")
	}
}
