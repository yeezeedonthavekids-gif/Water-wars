# Testing

- `npm run typecheck` checks TypeScript strictly.
- `npm test` runs unit tests for the parsers and the alert decision engine (RDAP, CT, robots.txt, meta/X-Robots-Tag, SPF/DMARC, confirmation and dedup logic, Stripe signatures).
- `npm run test:e2e` starts a mock internet (`tests/e2e/mock-server.mjs`: RDAP, DoH, crt.sh, Stripe API, three websites) and a real local Worker with a fresh local D1 database, then drives about 70 end-to-end assertions: every public page, free checks, CSRF, magic-link login (including replay), bulk add with plan limits, cron runs, confirmed alerts with no duplicates, noindex and MX-removal regressions, recovery, reports, white-label, Stripe checkout and webhooks (signature, idempotent revenue, upgrade and downgrade pausing), support auto-answers, admin, rate limits and account deletion.

`HTTP_BASE_OVERRIDE` and `STRIPE_API_BASE` exist only so the E2E test can point at the mock server. Leave them unset in production.
