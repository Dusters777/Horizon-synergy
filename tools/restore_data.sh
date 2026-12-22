#!/usr/bin/env bash
# Brings back the last published data, so the engine can say what changed.
set -euo pipefail
mkdir -p docs/data
if git fetch -q --depth 1 origin data 2>/dev/null; then
  git archive FETCH_HEAD | tar -x -C docs/data
  echo "Restored previous data"
else
  echo "No previous data yet"
fi
