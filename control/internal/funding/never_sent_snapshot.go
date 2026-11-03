package funding

import (
	"encoding/json"
	"math"
	"regexp"
	"strconv"
)

var neverSentID = regexp.MustCompile(`^fi_never_[0-9a-f]{32}$`)

func jsonEqual(a, b any) bool {
	x, e := json.Marshal(a)
	y, f := json.Marshal(b)
	return e == nil && f == nil && string(x) == string(y)
}

// Snapshot recomputes the existing job-create float64 rule, never ConfirmFrozenFen.
func proofNeed(job map[string]any) (int64, map[string]any, bool) {
	keys := []string{"cpus", "mem_mb", "time_sec", "pipeline_price_fen", "token_estimate_fen"}
	v := make([]int64, len(keys))
	for i, key := range keys {
		s, ok := job[key].(string)
		if !ok {
			return 0, nil, false
		}
		n, e := strconv.ParseInt(s, 10, 32)
		if e != nil || n < 0 || (i < 3 && n == 0) {
			return 0, nil, false
		}
		v[i] = n
	}
	pipeline, ok := job["pipeline_id"].(string)
	if !ok || pipeline == "" {
		return 0, nil, false
	}
	need := math.Ceil((float64(v[3]) + 5.0*float64(v[0])*(float64(v[2])/3600.0) + float64(v[4])) * 1.3)
	if math.IsNaN(need) || math.IsInf(need, 0) || need < 1 || need >= 9223372036854775808.0 {
		return 0, nil, false
	}
	req := map[string]any{"pipelineId": pipeline, "cpus": job["cpus"], "memMb": job["mem_mb"], "timeSec": job["time_sec"], "pipelinePriceFen": job["pipeline_price_fen"], "tokenEstimateFen": job["token_estimate_fen"]}
	return int64(need), req, true
}
func validateNeverSent(m *Metadata, items []materialized, jobs map[string]map[string]any, issue func(string)) map[string]bool {
	result := map[string]bool{}
	counts := map[string]int{}
	for _, item := range items {
		if item.section == "neverSent" {
			id, _ := item.value["job_id"].(string)
			counts[id]++
		}
	}
	for _, item := range items {
		if item.section != "neverSent" {
			continue
		}
		p := item.value
		id, _ := p["job_id"].(string)
		j, exists := jobs[id]
		valid := exists && counts[id] == 1 && neverSentID.MatchString(id) && p["protocol"] == "1" && p["reason"] == "insufficient_balance" && p["user_id"] == m.UserID && j["user_id"] == m.UserID && p["scope_generation"] == "1" && p["current_scope_generation"] == p["scope_generation"] && p["backing_clear"] == true
		valid = valid && j["status"] == "failed" && j["bill_id"] == nil && j["external_id"] == "" && j["started_at"] == nil && j["ended_at"] != nil && j["error"] == "insufficient_balance" && j["created_at"] == p["created_at"] && j["updated_at"] == p["created_at"] && j["ended_at"] == p["created_at"] && jsonEqual(p["job_json"], j)
		need, req, ok := proofNeed(j)
		n, ne := number(p, "required_fen")
		a, ae := number(p, "available_fen")
		f, fe := number(p, "frozen_fen")
		valid = valid && ok && ne == nil && ae == nil && fe == nil && jsonEqual(p["request_json"], req)
		if valid {
			valid = n.IsInt64() && n.Int64() == need && a.Sign() >= 0 && f.Sign() >= 0 && a.Cmp(n) < 0
		}
		for _, other := range items {
			r := other.value
			if (other.section == "bills" || other.section == "operations") && r["job_id"] == id {
				valid = false
			}
			if other.section == "ledger" && r["ref_id"] == id {
				valid = false
			}
		}
		if !valid {
			issue("never_sent_provenance_invalid")
		} else {
			result[id] = true
		}
	}
	return result
}
