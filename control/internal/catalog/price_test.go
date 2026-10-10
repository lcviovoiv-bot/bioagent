package catalog

import "testing"

func TestPriceFenMatchesNextCatalog(t *testing.T) {
	if len(List()) != 67 {
		t.Fatalf("sku count=%d want 67", len(List()))
	}
	plot, ok := PriceFen("plot-agent-v1", 9, 7200)
	if !ok || plot != 40 {
		t.Fatalf("plot=%d ok=%v", plot, ok)
	}
	bulk, ok := PriceFen("bulk-rnaseq-v1", 3, 0)
	if !ok || bulk != 1800 {
		t.Fatalf("bulk=%d ok=%v", bulk, ok)
	}
	enrich, ok := PriceFen("enrichment-v1", 9, 0)
	if !ok || enrich != 150 {
		t.Fatalf("enrichment=%d ok=%v", enrich, ok)
	}
	sc, ok := PriceFen("scrna-seq-v1", 3, 0)
	if !ok || sc != 6000 {
		t.Fatalf("scrna=%d ok=%v", sc, ok)
	}
	if _, ok := PriceFen("sandbox-96", 1, 7200); ok {
		t.Fatal("removed sku should miss")
	}
	if _, ok := PriceFen("lab-liquid-handler-v1", 1, 0); ok {
		t.Fatal("removed sku should miss")
	}
	if _, ok := PriceFen("not-a-sku", 1, 1); ok {
		t.Fatal("unknown sku should miss")
	}
	sku, ok := Lookup("biogenius-v1")
	if !ok || sku.PriceFen != 800 || sku.Maturity != "hybrid" {
		t.Fatalf("biogenius sku %+v ok=%v", sku, ok)
	}
}
