#!/usr/bin/env bash
A="$HOME/biogenius-agent/pipelines/tianhe/analysis.py"
echo "=== pipeline_id body ==="
grep -n "def pipeline_id" "$A"
sed -n "$(grep -n 'def pipeline_id' "$A" | cut -d: -f1),+30p" "$A"
echo
echo "=== how adapter invokes run_task.sh (local repo grep not possible; check job-logs) ==="
ls -1t /vol8/home/hnyy_lc/zhisheng-test/job-logs | head -6
echo
echo "=== sample job-log entry ==="
f=$(ls -1t /vol8/home/hnyy_lc/zhisheng-test/job-logs/* 2>/dev/null | head -1); echo "file=$f"; head -30 "$f" 2>/dev/null
