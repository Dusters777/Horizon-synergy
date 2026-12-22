#!/usr/bin/env bash
# Puts the dashboard's data on the `data` branch as one commit, so the repository never bloats.
# usage: publish_data.sh <folder> <message>
set -euo pipefail
src=$(cd "$1" && pwd); msg=$2
tmp=$(mktemp -d)
cp "$src"/*.json "$tmp"/
cp "$src"/*.md "$tmp"/ 2>/dev/null || true
cd "$tmp"
git init -q -b data
git config user.name "horizon-bot"
git config user.email "horizon-bot@users.noreply.github.com"
git add -A
git commit -q -m "$msg"
git push -q --force "https://x-access-token:${GITHUB_TOKEN}@github.com/${GITHUB_REPOSITORY}.git" data
echo "Published $(ls | wc -l) files to the data branch"
