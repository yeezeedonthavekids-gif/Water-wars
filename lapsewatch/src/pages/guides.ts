import type { Env } from "../env";
import { page } from "./layout";

export interface Guide { slug: string; title: string; description: string; body: string }

export const GUIDES: Guide[] = [
  {
    slug: "domain-expiry-monitoring-for-agencies",
    title: "Domain expiry monitoring for web agencies: a practical checklist",
    description: "Why client domains still lapse even with auto-renew on, what happens day by day after expiry, and how to monitor a whole client portfolio.",
    body: `
<p>A lapsed domain takes the website <b>and</b> the client's email offline at the same time. For an agency it is one of the most embarrassing failures because it is entirely preventable, and because the client usually controls the registrar account.</p>
<h2>Why domains lapse even with auto-renew on</h2>
<ul><li><b>Expired card on file.</b> Auto-renew fails, and the warning email goes to…</li><li><b>…a dead inbox.</b> Renewal notices go to the registrant contact on file, often a former employee, a personal address, or the previous agency.</li><li><b>Split ownership.</b> The client owns the registrar account, you own the hosting. Each assumes the other is watching.</li><li><b>Acquisitions and rebrands.</b> Old domains that still redirect or receive email are easy to forget.</li></ul>
<h2>What happens after the expiry date</h2>
<p>For most gTLDs such as .com, the registrar typically keeps the domain in an <i>auto-renew grace period</i> after expiry, often parking it or showing an expired page, then moves it to a <i>redemption period</i> where recovery costs much more, then to <i>pending delete</i>, after which anyone can register it. The exact length of each phase depends on the registry and registrar, so check your registrar's policy rather than assuming you have weeks.</p>
<h2>A monitoring checklist</h2>
<ol><li>Keep a list of every client domain, including old ones that only redirect or receive email.</li><li>Check expiry dates from the registry's RDAP record, not a spreadsheet someone updated once.</li><li>Alert well in advance (30 days) and again close to the date (7, 3, 1 days).</li><li>Alert immediately on registry statuses such as <i>clientHold</i>, <i>redemptionPeriod</i> or <i>pendingDelete</i>.</li><li>Send the client a periodic report so that ownership of the renewal is explicit.</li></ol>
<p>This is exactly what our daily checks automate. Try the <a href="/#check">free instant check</a> on a client domain.</p>`,
  },
  {
    slug: "accidental-noindex-robots-txt",
    title: "Accidental noindex and robots.txt: how sites vanish from Google after a deploy",
    description: "The four ways staging settings leak into production and hide a site from search, how to spot each one, and how to get alerted automatically.",
    body: `
<p>A site can look perfect to every visitor while telling search engines to go away. This often happens when settings from a staging environment are deployed to production.</p>
<h2>The four usual culprits</h2>
<ol>
<li><b>Meta robots noindex.</b> <span class="kbd">&lt;meta name="robots" content="noindex"&gt;</span> left in a template. WordPress adds it when "Discourage search engines from indexing this site" is ticked under Settings → Reading.</li>
<li><b>X-Robots-Tag header.</b> A server or CDN rule that sends <span class="kbd">X-Robots-Tag: noindex</span> on staging and gets copied to production. It is invisible in the page source.</li>
<li><b>robots.txt Disallow: /</b> A staging robots.txt that blocks everything gets deployed. Note that robots.txt blocks <i>crawling</i>; Google's own documentation says to use noindex, not robots.txt, to keep a page out of results. A blanket Disallow still stops Google from seeing new content and updates.</li>
<li><b>Canonical pointing at staging.</b> A <span class="kbd">rel="canonical"</span> that points to the staging domain tells Google that another URL is the main version.</li>
</ol>
<h2>How to check by hand</h2>
<ul><li>View the source of the homepage and search for <span class="kbd">noindex</span> and <span class="kbd">canonical</span>.</li><li>Check the response headers (<span class="kbd">curl -I https://example.com</span>) for X-Robots-Tag.</li><li>Open <span class="kbd">/robots.txt</span> and look for <span class="kbd">Disallow: /</span> under <span class="kbd">User-agent: *</span> or <span class="kbd">Googlebot</span>.</li><li>Use the URL Inspection tool in Google Search Console.</li></ul>
<h2>Recovering</h2>
<p>Remove the directive, then request re-indexing in Search Console and resubmit the sitemap. Google's guidance is that a technical deindexing like this does not need a reconsideration request, but recovery is not instant, which is why catching it on day one matters.</p>
<p>We check every monitored homepage daily for all four signals. <a href="/#check">Run a free check</a>.</p>`,
  },
  {
    slug: "ssl-certificate-45-day-lifetimes",
    title: "45-day SSL certificates are coming: what breaks and how to monitor renewals",
    description: "Certificate lifetimes are shrinking to 47 days by 2029. Why silent renewal failures become more dangerous and how to monitor them across many sites.",
    body: `
<p>Industry rules will cap publicly trusted TLS certificate lifetimes at <b>47 days from March 15, 2029</b>, and Let's Encrypt has announced it will cut its default lifetime from 90 to 45 days by February 2028 (see Let's Encrypt's <a href="https://letsencrypt.org/docs/cert-lifetimes/" rel="noopener">certificate lifetime plans</a>).</p>
<h2>Why shorter lifetimes raise the stakes</h2>
<p>Automation is the point: shorter certificates force everybody to automate renewal. But automation fails quietly. A DNS change breaks the ACME challenge, a firewall blocks the validation request, an API token for DNS validation expires, or a server migration leaves the old cron job behind. With a 90-day certificate renewed at 30 days left, a failure gives you about a month of buffer. With 45-day certificates the buffer is much shorter.</p>
<h2>What to monitor</h2>
<ul><li><b>Remaining validity relative to lifetime</b>, not a fixed "14 days" rule. A 45-day certificate with 14 days left is normal; a 1-year certificate with 14 days left is an emergency in progress.</li><li><b>Whether a newer certificate has been issued</b>, which public Certificate Transparency logs show.</li><li><b>Whether the live site actually serves a valid certificate.</b> A renewed certificate that was never installed still breaks the site.</li></ul>
<p>Let's Encrypt also recommends enabling ACME Renewal Information (ARI) in your client where supported.</p>
<p>Our SSL check scales its thresholds with each certificate's lifetime and pairs it with a daily live HTTPS check. <a href="/#check">Try it on any domain</a>.</p>`,
  },
  {
    slug: "spf-dmarc-checklist-small-business",
    title: "SPF, DKIM and DMARC: the minimum every client domain needs now",
    description: "What Gmail, Yahoo and Microsoft require from senders, the most common SPF mistakes, and how to notice when someone breaks your email DNS.",
    body: `
<p>Gmail and Yahoo began enforcing new sender requirements in 2024, and Microsoft followed for Outlook.com consumer domains in May 2025. Bulk senders (roughly 5,000+ messages a day to these providers) need SPF, DKIM and a DMARC record of at least <span class="kbd">p=none</span> with alignment. Smaller senders need at least SPF or DKIM. In practice every domain that sends mail should have all three.</p>
<h2>The common mistakes</h2>
<ul><li><b>Two SPF records.</b> Adding a new email tool by creating a second <span class="kbd">v=spf1</span> TXT record instead of merging it into the first. More than one SPF record makes SPF fail.</li><li><b>No DMARC record</b> at <span class="kbd">_dmarc.example.com</span>.</li><li><b>MX records deleted during a website migration.</b> Someone moves DNS to a new host, recreates the website records, and forgets email. Mail starts bouncing.</li><li><b>Too many DNS lookups</b> in SPF (the limit is 10).</li></ul>
<h2>Watching for changes</h2>
<p>Email DNS is usually set up once and forgotten, which is why breakage goes unnoticed. Recording MX, SPF and DMARC daily and alerting on any change turns a silent problem into a same-day fix.</p>
<p>Our email DNS check does this for every monitored domain. <a href="/#check">Check a domain now</a>.</p>`,
  },
];

export function guidesIndex(env: Env, user: { email: string } | null): Response {
  return page(env, { title: `Guides — ${env.APP_NAME}`, user, canonical: "/guides", description: "Practical guides on domain expiry, SSL renewals, accidental noindex and email DNS for agencies and site owners." }, `
<h1>Guides</h1><p class="lead">Practical notes on the silent ways websites break.</p>
<div class="grid">${GUIDES.map((g) => `<a class="card" style="text-decoration:none;color:inherit" href="/guides/${g.slug}"><h3>${g.title}</h3><p class="muted small" style="margin:0">${g.description}</p></a>`).join("")}</div>`);
}

export function guidePage(env: Env, user: { email: string } | null, g: Guide): Response {
  return page(env, { title: `${g.title} — ${env.APP_NAME}`, user, canonical: `/guides/${g.slug}`, description: g.description }, `
<article><p class="small"><a href="/guides">← Guides</a></p><h1>${g.title}</h1>${g.body}
<div class="card" style="margin-top:30px"><h3>Monitor all your client sites automatically</h3><p class="muted">Free for 3 sites. No install, no card.</p><a class="btn" href="/login?signup=1">Start free</a></div></article>`);
}
