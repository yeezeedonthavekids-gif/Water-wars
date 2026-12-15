# Phase 1–2: Opportunity research and selection

Research done 2026-12-15 with web searches. Figures below come from the cited sources. Where sources disagreed, that's noted. Scores (1–5, higher is better) are my judgement and are not measured data. For **Competition** and **Acquisition**, 5 means weak competition and easy acquisition.

## Key findings

- **Domain lapses are a real, recurring, expensive failure.** Documented cases include Regions Bank's site going offline in 2013 after it failed to renew its domain, Parker Hannifin losing tema.com (later sold at auction for $43,805), Marketo's 2017 lapse, and a May 2026 Netlify forum post about a business stuck in `clientHold` with its email down ([HostGator](https://www.hostgator.com/blog/brands-forgot-renew-domain-name/), [Netlify forum](https://answers.netlify.com/t/urgent-joshidigital-com-expired-clienthold-status-need-manual-renewal-business-email-down/161981.md)). Agency-focused write-ups describe agencies being held liable for recovery costs ([dev.to](https://dev.to/instarenewal/the-real-cost-to-an-agency-when-a-clients-domain-silently-expires-53i2)).
- **Accidental noindex / robots.txt deploys are a recurring SEO disaster**, with Moz Q&A threads, Search Engine Land case studies, and a vendor (PageCrawl) writing specifically about "indexability regression alerts" ([Search Engine Land](https://searchengineland.com/site-deindexed-google-453826), [PageCrawl](https://pagecrawl.io/blog/noindex-canonical-robots-regression-monitoring)).
- **Certificate lifetimes are shrinking.** The cap falls to 47 days on March 15, 2029, and Let's Encrypt moves to 45 days by February 2028, so silent renewal failures leave less time to react ([Let's Encrypt](https://letsencrypt.org/docs/cert-lifetimes/)).
- **Email authentication is now enforced.** Gmail and Yahoo since 2024, Microsoft since May 5, 2025: SPF, DKIM and DMARC for bulk senders ([Proofpoint](https://www.proofpoint.com/us/blog/email-and-cloud-threats/clock-ticking-stricter-email-authentication-enforcements-google-start), [EasyDMARC guide](https://easydmarc.com/blog/google-yahoo-microsoft-icloud/)).
- **Agencies already sell recurring "care plans" with monthly reports.** Client-facing prices run from about $25 to $600+ per month, and every Seahawk plan includes a monthly care report ([Seahawk](https://seahawkmedia.com/wordpress/wordpress-website-care-plans-guide/), [Wbcom](https://wbcomdesigns.com/wordpress-care-plans-offer-website-maintenance-services/)). A tool that produces report content feeds directly into revenue the agency already earns.
- **Competitor pricing.** UptimeRobot puts SSL and domain-expiry monitoring on paid tiers; third-party listings say Team at about $29–34/month ([Capterra](https://www.capterra.com/p/234440/Uptimerobot/pricing/)). Little Warden covers many of these checks, but a 2026 review calls it expensive with no free plan ([MakerStack](https://makerstack.co/reviews/little-warden-review/)). Visualping: free tier, paid from about $10–14/month ([Visualping](https://visualping.io/blog/visualping-pricing-explained)). Healthchecks.io: 20 free checks, $20/month for 100 ([Healthchecks](https://healthchecks.io/docs/healthchecks_cronitor_comparison/)). DMARC: Cloudflare's is free for Cloudflare DNS, Postmark has a free digest and charges $14/month per domain for the paid tier ([emailtooltester](https://www.emailtooltester.com/en/blog/free-dmarc-monitoring/), [Cloudflare](https://blog.cloudflare.com/dmarc-management-ga)). Dunning: Churn Buster from $269/month, small alternatives from $19–29 ([G2](https://www.g2.com/products/churn-buster/pricing), [dev.to](https://dev.to/astraedus/i-compared-6-dunning-tools-for-stripe-saas-heres-what-i-found-4n7b)).
- **The data needed is free and keyless.** RDAP via the IANA bootstrap file or rdap.org ([dev.to](https://dev.to/0012303/theres-a-free-whois-api-look-up-any-domains-registration-data-programmatically-3mg2)), DNS-over-HTTPS, and Certificate Transparency logs.

## 16 opportunities scored

| # | Opportunity | Demand | Competition | Automation | Recurring | Startup cost | Acquisition | Profit | Total /35 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **Silent-failure monitor for agencies (domain, SSL, noindex, email DNS + client reports)** | 4 | 3 | 5 | 5 | 5 | 3 | 4 | **29** |
| 2 | SEO indexability regression monitor (alone) | 3 | 3 | 5 | 4 | 5 | 3 | 3 | 26 |
| 3 | Stripe failed-payment recovery for small SaaS | 4 | 2 | 4 | 5 | 4 | 2 | 4 | 25 |
| 4 | White-label WordPress care-report plugin | 4 | 2 | 3 | 5 | 4 | 3 | 4 | 25 |
| 5 | Domain expiry monitor (alone) | 3 | 2 | 5 | 4 | 5 | 3 | 2 | 24 |
| 6 | Cron/heartbeat job monitoring | 3 | 1 | 5 | 5 | 5 | 2 | 3 | 24 |
| 7 | DMARC aggregate-report analysis | 4 | 1 | 4 | 5 | 4 | 2 | 3 | 23 |
| 8 | Hosted status pages | 3 | 1 | 5 | 5 | 5 | 2 | 2 | 23 |
| 9 | SSL expiry monitor (alone) | 3 | 1 | 5 | 4 | 5 | 2 | 2 | 22 |
| 10 | Uptime monitoring | 4 | 1 | 5 | 5 | 4 | 1 | 2 | 22 |
| 11 | Public-records keyword alerts (e.g. Federal Register) | 2 | 3 | 4 | 4 | 5 | 2 | 2 | 22 |
| 12 | Broken-link checker with monthly reports | 3 | 2 | 4 | 4 | 3 | 3 | 2 | 21 |
| 13 | IP/domain email blocklist monitoring | 3 | 2 | 4 | 4 | 4 | 2 | 2 | 21 |
| 14 | ICS calendar feeds for compliance/tax deadlines | 2 | 3 | 4 | 3 | 5 | 3 | 1 | 21 |
| 15 | Website change detection | 3 | 1 | 4 | 4 | 3 | 2 | 3 | 20 |
| 16 | Privacy/cookie policy generator | 3 | 1 | 5 | 2 | 5 | 2 | 2 | 20 |

## Why #1 wins

1. **A buyer who already pays for this outcome.** Agencies sell monthly care plans that promise exactly this kind of protection, and they have to show clients a report. At $9–79/month, our price is a small slice of one client's retainer, and the white-label report helps justify that retainer.
2. **Bundling beats the single-check tools.** Domain-only, SSL-only and uptime tools are crowded. Free tiers (UptimeRobot, Healthchecks, Cloudflare DMARC) make them hard to charge for. Putting all the silent failures into one daily report per client site, priced per portfolio, is a different product from what those tools offer.
3. **Fully automated fulfilment.** Every check is deterministic and uses free public data (RDAP, DoH, CT logs, public HTTP). There are no AI costs, no human in the loop, and no access to client sites.
4. **Built-in distribution.** The free instant check is a lead magnet and search target, guides capture problem searches, and every free or Freelancer report link carries a "Monitoring by" footer that agencies send to their clients, plus a referral reward.
5. **Low churn by design.** Once a portfolio is loaded and reports go to clients, switching costs are real.

**Rejected despite high scores:** dunning (#3) needs Stripe Connect and has a high trust barrier for a new brand. The WP plugin (#4) needs access to client sites and plugin support, so it is not hands-off. Standalone indexability (#2) is part of #1.

## Risks (honest)

- **No validation yet.** Nobody has paid. The first test is whether agencies convert from the free 3-site tier.
- **Established competitors.** Little Warden, WP Umbrella, ManageWP and others cover some of this. Our edge is price, bundling and frictionless setup, not unique technology.
- **Data sources.** crt.sh is sometimes slow or down. Cert Spotter is the fallback, and both being unavailable produces "unknown" (no false alerts). Some ccTLDs don't publish expiry dates.
