// Package catalog is a small read model for the scaffold. It is not the live
// 69-SKU workbench list; prices for the three demo pipelines match src/lib/money.ts.
package catalog

import "fmt"

// Pipeline is the price the control plane freezes against.
type Pipeline struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	PriceFen int64  `json:"priceFen"`
}

// Demo is the scaffold catalog. plot 40, bulk 600, biogenius 800 fen.
var Demo = []Pipeline{
	{ID: "plot-agent-v1", Name: "Plot Agent", PriceFen: 40},
	{ID: "bulk-rnaseq-v1", Name: "Bulk RNA-seq", PriceFen: 600},
	{ID: "biogenius-v1", Name: "BioGenius", PriceFen: 800},
}

// Lookup returns a demo pipeline.
func Lookup(id string) (Pipeline, error) {
	for _, p := range Demo {
		if p.ID == id {
			return p, nil
		}
	}
	return Pipeline{}, fmt.Errorf("unknown pipeline %q", id)
}
