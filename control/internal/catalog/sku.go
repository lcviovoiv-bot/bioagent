package catalog

import (
	_ "embed"
	"encoding/json"
	"math"
)

//go:embed skus.json
var rawSKUs []byte

// SKU is a billing row copied from src/lib/pipelines/catalog.ts.
// Presentation fields (domains, honesty notes, retrieval) stay in Next.
type SKU struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Description    string `json:"description"`
	PriceFen       int64  `json:"priceFen"`
	PriceMode      string `json:"priceMode"`
	DefaultCpus    int    `json:"defaultCpus"`
	DefaultMemMb   int    `json:"defaultMemMb"`
	DefaultTimeSec int    `json:"defaultTimeSec"`
	Maturity       string `json:"maturity"`
}

var (
	skus []SKU
	byID map[string]SKU
)

func init() {
	if err := json.Unmarshal(rawSKUs, &skus); err != nil {
		panic("catalog skus.json: " + err.Error())
	}
	byID = make(map[string]SKU, len(skus))
	for _, sku := range skus {
		byID[sku.ID] = sku
	}
}

// List returns the billing SKU table in catalog.ts order.
func List() []SKU {
	out := make([]SKU, len(skus))
	copy(out, skus)
	return out
}

// Lookup returns a SKU by id.
func Lookup(id string) (SKU, bool) {
	sku, ok := byID[id]
	return sku, ok
}

// PriceFen matches src/lib/pipelines/catalog.ts pipelinePriceFen.
// Unknown ids return ok=false. sampleCount below 1 counts as 1.
// timeSec of 0 still bills one hour for per_hour SKUs (JS treats 0 as a number).
func PriceFen(id string, sampleCount, timeSec int) (int64, bool) {
	sku, ok := byID[id]
	if !ok {
		return 0, false
	}
	switch sku.PriceMode {
	case "per_sample":
		n := sampleCount
		if n < 1 {
			n = 1
		}
		return sku.PriceFen * int64(n), true
	case "per_hour":
		sec := timeSec
		if sec < 0 {
			sec = sku.DefaultTimeSec
		}
		hours := int(math.Ceil(float64(sec) / 3600))
		if hours < 1 {
			hours = 1
		}
		return sku.PriceFen * int64(hours), true
	default:
		return sku.PriceFen, true
	}
}
