#!/bin/sh
# Runs the end-to-end tests against a throwaway server + database.
set -e
cd "$(dirname "$0")/.."
DB=$(mktemp -d)/test.db
DB_PATH="$DB" ADMIN_PASSWORD=test API_KEY=k123 PORT=5599 node --no-warnings server.js >/dev/null 2>&1 &
PID=$!; trap 'kill $PID' EXIT; sleep 1.5
node --no-warnings tests/e2e.mjs http://localhost:5599 "$DB"
