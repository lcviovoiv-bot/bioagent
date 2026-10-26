#!/usr/bin/env bash
set -u
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROFILE="/d/Bioserver/_rea_web/_cdp_profile"
if ! curl -s --max-time 2 http://127.0.0.1:9333/json/version >/dev/null 2>&1; then
  "$CHROME" --remote-debugging-port=9333 --user-data-dir="$PROFILE" \
     --no-first-run --no-default-browser-check "https://biomni.phylo.bio/" >/dev/null 2>&1 &
  for i in $(seq 1 40); do curl -s --max-time 1 http://127.0.0.1:9333/json/version >/dev/null 2>&1 && break; sleep 1; done
fi
node r9_fetch.js
