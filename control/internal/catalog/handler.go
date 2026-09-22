package catalog

import (
	"encoding/json"
	"net/http"
)

func Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/catalog", HandleList)
	mux.HandleFunc("GET /v1/catalog/{id}", HandleGet)
}

func HandleList(w http.ResponseWriter, r *http.Request) {
	items := List()
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"items": items,
		"count": len(items),
		"note":  "billing SKUs synced from src/lib/pipelines/catalog.ts",
	})
}

func HandleGet(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	sku, ok := Lookup(r.PathValue("id"))
	if !ok {
		w.WriteHeader(http.StatusNotFound)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": "unknown pipeline"})
		return
	}
	_ = json.NewEncoder(w).Encode(sku)
}
