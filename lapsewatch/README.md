# Lapsewatch

**Catch the quiet website failures before your clients do.** Daily monitoring of every client site for:

- **Domain expiry and registry status** (RDAP)
- **SSL renewals that stopped** (Certificate Transparency, thresholds scale with certificate lifetime)
- **Accidental noindex**: meta robots, X-Robots-Tag, robots.txt `Disallow: /`, canonical pointing elsewhere
- **Email DNS**: MX removed, duplicate or missing SPF, missing DMARC, any change
- **Nameserver changes** and **homepage health**

Agencies get confirmed alerts by email, Slack or Discord, plus a private, white-labelable report link per client site.

| | |
|---|---|
| Stack | Cloudflare Workers (TypeScript, no framework), D1 (SQLite), Cron Triggers |
| Payments | Stripe Checkout + Customer Portal + signed webhooks |
| Email | Resend (outbox with retries and a daily cap) |
| AI/paid APIs | None. All checks are deterministic and use free public data |
| Plans | Free (3 sites) · Freelancer $9 (25) · Agency $29 (150, white-label) · Studio $79 (500) |

## Docs
- [Research and why this business](docs/RESEARCH.md)
- [Deploy (step by step)](docs/DEPLOY.md)
- [How it runs itself](docs/OPERATIONS.md)
- [Testing](docs/TESTING.md)
- [Launch kit](marketing/LAUNCH.md)

## Develop
```bash
npm ci
npm run db:migrate:local
cp .dev.vars.example .dev.vars   # optional: Stripe test keys etc.
npm run dev                      # http://localhost:8787 ; emails are printed to the console
npm run typecheck && npm test && npm run test:e2e
```

## Layout
```
src/index.ts        routes, CSRF/security headers
src/monitor.ts      scheduler, confirmation/alert decision engine, health
src/checks/*        domain (RDAP), dns (DoH), ssl (CT logs), http (homepage, robots, noindex)
src/stripe.ts       checkout, portal, webhooks, referral rewards
src/outbox.ts       email/webhook delivery with retries and a daily cap
src/pages/*         server-rendered HTML (marketing, app, report, admin)
migrations/         D1 schema
scripts/prospects.mjs  weekly public-thread digest (read-only)
```
