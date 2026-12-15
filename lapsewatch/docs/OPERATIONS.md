# How the business runs itself

| Function | Automation | Where |
|---|---|---|
| Onboarding | Passwordless email sign-in. A domain from the free check is added automatically, and a plan picked on the pricing page goes straight to Stripe Checkout | `src/index.ts` (`/login`, `/auth`) |
| Payment collection | Stripe Checkout subscriptions, plan changes through the Stripe customer portal, signed webhooks update plans, failed-payment emails | `src/stripe.ts` |
| Fulfilment | A cron job every minute checks due sites (about daily per site), confirms problems after a 15-minute re-check, then queues alerts | `src/monitor.ts` |
| Delivery | Outbox with retries and exponential backoff (6 attempts), email via Resend, Slack/Discord webhooks | `src/outbox.ts` |
| Plan enforcement | Downgrades pause sites over the limit, upgrades resume them | `src/sites.ts` |
| Retention | Monthly summary email with each client's report link, and recovery messages | `queueMonthlyReports` |
| Referrals | `?ref=` links. When a referred user pays, the referrer gets 5 extra sites, permanently | `src/stripe.ts` |
| Support | FAQ auto-answer on the page and by email, the message forwarded to `ADMIN_EMAIL`, and an inbox in `/admin` | `/support` |
| Analytics | Cookie-less pageviews, plus a funnel: free check → signup → activation → checkout → paid | `src/analytics.ts`, `/admin` |
| Revenue/expenses | Stripe invoices and refunds go to the ledger automatically, and you add expenses in `/admin` | `ledger` table |
| Self-monitoring | `/health` endpoint. The cron self-check emails the owner (at most every 6h) about overdue sites, failed deliveries or data-source outages. Unhandled errors also email the owner (throttled) | `healthSnapshot`, `adminNotice` |
| Cost control | No paid APIs. A daily email cap keeps sending inside the free tier and defers the overflow to the next day. Rate limits cover free checks, logins, support and re-checks | `EMAIL_DAILY_CAP`, `rateLimit` |
| Improvement | `/admin` shows rule-based "suggested focus" from funnel conversion rates | `suggestions()` |
| Prospecting | A weekly GitHub Action builds a reading list of public HN/StackExchange posts about these problems. It never posts or contacts anyone | `scripts/prospects.mjs` |

## Your ongoing work (about 1 hour/week)
- Read the weekly prospect digest and answer the threads where you can genuinely help. Disclose that you run the tool.
- Reply to support messages the auto-answer didn't resolve.
- Glance at `/admin` once a week.
