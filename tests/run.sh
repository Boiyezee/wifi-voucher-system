#!/bin/sh
# Runs the end-to-end tests against throwaway servers + databases.
set -e
cd "$(dirname "$0")/.."
start() { FX_OFF=1 DB_PATH="$1" ADMIN_PASSWORD=test OWNER_USERNAME=Boss OWNER_PASSWORD=ownerpw API_KEY=k123 PORT=$2 node --no-warnings server.js >/dev/null 2>&1 & }
DB1=$(mktemp -d)/test.db; start "$DB1" 5599; P1=$!
DB2=$(mktemp -d)/test.db; EMAIL_API_KEY=xkeysib-test EMAIL_FROM=noreply@bluehub.test EMAIL_API_URL=http://localhost:5590/send FX_URL=http://localhost:5590/cbl PAYPAL_CLIENT_ID=cid PAYPAL_SECRET=sec PAYPAL_API_URL=http://localhost:5590/paypal OWNER_EMAIL=owner@bluehub.test start "$DB2" 5598; P2=$!
DB3=$(mktemp -d)/test.db; start "$DB3" 5597; P3=$!
DB4=$(mktemp -d)/test.db; RADIUS_PORT=5612 start "$DB4" 5596; P4=$!
trap 'kill $P1 $P2 $P3 $P4' EXIT; sleep 1.5
echo "Voucher site:"; node --no-warnings tests/e2e.mjs http://localhost:5599 "$DB1"
echo "Control Panel + client sites:"; node --no-warnings tests/saas.mjs http://localhost:5598 "$DB2"
echo "Cashiers + resellers:"; node --no-warnings tests/team.mjs http://localhost:5597 "$DB3"
echo "Routers + RADIUS:"; node --no-warnings tests/routers.mjs http://localhost:5596 "$DB4" 5612
