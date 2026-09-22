package catalog

import (
	"encoding/json"
	"net/http"
)

type SKU struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Maturity    string `json:"maturity"`
}

// Seed subset for P0 health of contract; full 69 SKUs land in P1 sync-from-TS.
var seed = []SKU{
	{ID: "plot-agent-v1", Name: "Plot Agent 科研画图", Description: "本地出图演示", Maturity: "demo"},
	{ID: "bulk-rnaseq-v1", Name: "Bulk RNA-Seq 标准分析", Description: "counts 差异分析演示", Maturity: "demo"},
	{ID: "biogenius-v1", Name: "BioGenius 多智能体分析", Description: "复杂轨网关编排", Maturity: "hybrid"},
}

func HandleList(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": seed,
		"count": len(seed),
		"note":  "P0 seed catalog; full sync from Next catalog.ts in P1",
	})
}
