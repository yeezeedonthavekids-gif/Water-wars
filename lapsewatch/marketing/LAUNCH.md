# Launch kit

All copy is factual: no invented testimonials, customer counts or results. Post it yourself from your own accounts, and follow each community's self-promotion rules.

## One-liner
Lapsewatch checks every client website daily for expiring domains, SSL renewals that stopped, accidental noindex and broken email DNS, and gives agencies a shareable monthly report for each client.

## Show HN
**Title:** Show HN: Lapsewatch – daily checks for the quiet ways client websites break

**Body:**
I kept seeing the same post-mortems: a client domain lapsed because the renewal email went to an ex-employee, a staging robots.txt shipped to production, auto-renew for a certificate died after a DNS move, or someone deleted the MX records during a site migration. Uptime monitors don't catch any of these until it's too late.

Lapsewatch checks each site once a day using only public data: registry RDAP for expiry and status, Certificate Transparency logs for certificate renewals (thresholds scale with certificate lifetime, so it keeps working when lifetimes drop to 45 days), the homepage and robots.txt for noindex, and DoH for NS/MX/SPF/DMARC changes. Problems are re-checked 15 minutes later before alerting. Every site gets a private report link that agencies can send to clients.

It runs on Cloudflare Workers + D1 with no AI and no agents on your servers. There's a free instant check on the homepage (no signup), and the free plan covers 3 sites. I'd love feedback on false positives and on checks you'd add.

## Indie Hackers / r/webdev (where allowed) / agency communities
**Title:** I built a daily "silent failure" check for client sites, with reports you can send to clients

**Body:** Same story as above, plus: "If you sell care plans, the monthly report link is meant to show clients what you're watching for them. Agency plan is $29/mo for 150 sites with your agency name on the reports."

## Product Hunt
- **Tagline:** Catch the quiet website failures before your clients do
- **Topics:** Developer Tools, SEO, Web Hosting
- **First comment:** why it exists, what's checked, what's not (daily, not real-time; some ccTLDs hide expiry dates).

## Directories to submit to (free listings)
Product Hunt, Indie Hackers products, AlternativeTo (as an alternative to Little Warden and UptimeRobot's domain/SSL checks), SaaSHub, BetaList, the Cloudflare Workers "Built With" showcase, and a GitHub `awesome-*` list for SEO and monitoring tools, where it fits the list's rules.

## Content plan (written once, ranks over time)
Four guides already ship at `/guides`. Next candidates: "What happens when a .com domain expires (day by day)", "WordPress 'Discourage search engines' left on: how to detect it across 50 sites", "Two SPF records: why email fails and how to merge them".

## Assets
- OG image: `/og.svg` (served by the app)
- Favicon: `/favicon.svg`
