# Deploying Lapsewatch

Everything runs on **Cloudflare Workers + D1 + Cron Triggers** (free plan), **Stripe** for payments, and **Resend** for email. Total fixed cost: one domain (about $10–15/year). Nothing below has been done yet: each step needs your accounts.

## What you need (and what it costs)

| Item | Why | Cost |
|---|---|---|
| Cloudflare account | Hosting, database, scheduled checks | Free plan |
| A domain (e.g. via Cloudflare Registrar) | Professional URL, and required to send email to customers | ~$10–15/year. **Needs your approval to buy.** |
| Stripe account | Subscriptions, invoices, customer portal | No monthly fee; per-transaction fees |
| Resend account | Sign-in links and alerts | Free tier (the app caps sending at 90 emails/day by default via `EMAIL_DAILY_CAP`) |

Verify current free-tier limits on each provider's pricing page before launch. I did not re-check them for this deployment.

## Steps

```bash
cd lapsewatch
npm ci
npx wrangler login                      # opens a browser, log in to Cloudflare
npx wrangler d1 create lapsewatch       # copy the database_id it prints into wrangler.toml
npm run db:migrate                      # creates the tables in the remote D1 database
```

1. **Domain.** Buy one (after you approve the spend), add it to Cloudflare, and set `APP_URL = "https://yourdomain.com"` in `wrangler.toml`. After the first deploy, add a Custom Domain for the Worker (Workers & Pages → lapsewatch → Settings → Domains & Routes).
2. **Resend.** Add your domain under Domains and publish the DNS records it shows (one click if the domain is on Cloudflare). Create an API key. Set `EMAIL_FROM = "Lapsewatch <alerts@yourdomain.com>"`.
3. **Stripe** (do this in test mode first, then repeat in live mode):
   - Products → create "Lapsewatch" with three **monthly recurring** prices: $9, $29, $79. Put the price IDs into `STRIPE_PRICE_FREELANCER`, `STRIPE_PRICE_AGENCY` and `STRIPE_PRICE_STUDIO`.
   - Settings → Billing → Customer portal: enable it, allow cancellations, invoice history, payment-method updates and switching between the three prices.
   - Developers → Webhooks → add the endpoint `https://yourdomain.com/stripe/webhook` with the events `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed` and `charge.refunded`. Copy the signing secret.
   - Optional: turn on Stripe Tax and the automatic emails for failed payments and receipts.
4. **Secrets** (never commit these):
   ```bash
   npx wrangler secret put STRIPE_SECRET_KEY       # sk_live_... (or sk_test_... first)
   npx wrangler secret put STRIPE_WEBHOOK_SECRET   # whsec_...
   npx wrangler secret put RESEND_API_KEY
   npx wrangler secret put ADMIN_EMAIL             # your email: gets ops alerts, unlocks /admin
   npx wrangler secret put SESSION_PEPPER          # any long random string: openssl rand -hex 32
   ```
5. **Deploy:** `npm run deploy`. The cron trigger (`* * * * *`) starts automatically.
6. **Smoke test:** open the site, run a free check, sign up with your own email, add a site, wait 2 minutes and confirm it shows a status. Buy the Freelancer plan with Stripe test card `4242 4242 4242 4242` and confirm the plan changes. Open `/admin`.
7. **External watchdog (recommended):** point a free uptime monitor (for example UptimeRobot's free plan) at `https://yourdomain.com/health`. It returns HTTP 503 if scheduled checks stop running, so you hear about it even if the Worker itself is broken.
8. **Search:** add the domain to Google Search Console and submit `/sitemap.xml`.

## Scaling notes

- The free Workers plan allows a limited number of outbound requests per invocation. One site check uses about 10, so `CHECK_BATCH = 4` per minute gives roughly 5,700 site checks a day. When `/admin` reports overdue sites, upgrade to Workers Paid (about $5/month) and raise `CHECK_BATCH` to about 80.
- The free plan also has a small CPU-time budget per invocation. If cron runs start failing on large pages or large CT responses, Workers Paid removes that limit. `/health` will tell you, because sites start going overdue.
