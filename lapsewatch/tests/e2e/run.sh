#!/usr/bin/env bash
# Starts the mock internet + a local Worker with a fresh database, runs the E2E suite, cleans up.
set -euo pipefail
cd "$(dirname "$0")/../.."
M=http://127.0.0.1:9999
rm -rf .wrangler/state
npx wrangler d1 migrations apply lapsewatch --local >/dev/null
node tests/e2e/mock-server.mjs > /dev/null 2>&1 & MOCK_PID=$!
WRANGLER_SEND_METRICS=false npx wrangler dev --local --port 8787 --test-scheduled \
  --var RDAP_BOOTSTRAP_URL:$M/iana/dns.json --var RDAP_FALLBACK_URL:$M/rdapfb/ --var DOH_URL:$M/dns-query \
  --var CT_URL:$M/crt/ --var CERTSPOTTER_URL:$M/certspotter --var HTTP_BASE_OVERRIDE:$M/web \
  --var STRIPE_API_BASE:$M --var STRIPE_SECRET_KEY:sk_test_mock --var STRIPE_WEBHOOK_SECRET:whsec_mock \
  --var STRIPE_PRICE_FREELANCER:price_free1 --var STRIPE_PRICE_AGENCY:price_ag1 --var STRIPE_PRICE_STUDIO:price_st1 \
  --var ADMIN_EMAIL:admin@owner.dev > /dev/null 2>&1 & DEV_PID=$!
trap 'kill $MOCK_PID $DEV_PID 2>/dev/null || true' EXIT
for i in $(seq 1 40); do curl -sf localhost:8787/health -o /dev/null -w '' 2>/dev/null && break; curl -s localhost:8787/ -o /dev/null && break; sleep 1; done
node tests/e2e/run.mjs
