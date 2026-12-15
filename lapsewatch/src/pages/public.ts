import type { Env } from "../env";
import { PLANS } from "../env";
import { esc, fmtDate } from "../util";
import { page, pill } from "./layout";
import type { CheckResult } from "../checks/types";
import { KIND_LABEL } from "../checks/types";

type U = { email: string } | null;

const CHECKS = [
  ["Domain expiry", "Reads the registry's own RDAP record daily. Reminders at 30, 14, 7, 3 and 1 days, and an immediate alert for redemption, hold or pending-delete status."],
  ["SSL renewals", "Notices when auto-renewal silently stops — thresholds scale with certificate lifetime, ready for 45-day certificates — plus an alert the moment HTTPS breaks."],
  ["Accidental noindex", "Catches a robots noindex tag, an X-Robots-Tag header, or a robots.txt <span class=kbd>Disallow: /</span> that slipped out of staging and into production."],
  ["Email DNS", "Alerts when MX records disappear (email starts bouncing), when SPF is duplicated or missing, and when DMARC is absent or changes."],
  ["Nameserver changes", "An unexpected nameserver change is how DNS hijacks and botched migrations start. You hear about it the same day."],
  ["Homepage health", "A daily look at the homepage response: server errors, 404s, broken redirects and origin certificate errors."],
];

const FAQ: [string, string][] = [
  ["Is this an uptime monitor?", "No. Uptime monitors ping every minute. We look for slow-moving, silent failures that uptime monitors miss: expiring domains, renewals that quietly stopped, accidental noindex, deleted MX records. Many agencies use both."],
  ["Do I need to install anything on client sites?", "No. Every check uses public data: registry RDAP records, public DNS, Certificate Transparency logs and the public homepage and robots.txt. Paste a list of domains and you are done."],
  ["How do the client reports work?", "Every site gets a private, unguessable report link that shows its current health and history. Send it to the client or include it in your care-plan email. On Agency and Studio plans the report shows your agency name instead of ours."],
  ["How often are sites checked?", "Every site is checked about once a day. When something looks wrong we re-check within about 15 minutes, and alert only if the problem is confirmed, so one network blip does not wake you up."],
  ["Can I cancel anytime?", "Yes. Plans are monthly and you can cancel from Settings in two clicks through the Stripe billing portal. You keep the Free plan afterwards."],
  ["Which domains are supported?", "Any domain whose registry publishes RDAP data, which covers .com, .net, .org and most new and country-code domains. Some registries (for example .de) do not publish expiry dates; for those we still watch registry status, DNS, SSL and indexing."],
];

export function homePage(env: Env, user: U, freeSites: number): Response {
  const p = PLANS;
  return page(env, { title: `${env.APP_NAME} — catch silent website failures before your clients do`, user, canonical: "/" }, `
<section class="hero">
  <div>
    <h1>Catch the quiet website failures before your clients do.</h1>
    <p class="lead">${esc(env.APP_NAME)} checks every client site daily for expiring domains, SSL renewals that stopped, accidental <b>noindex</b> and broken email DNS, and emails you before anything breaks. It also gives you a monthly report link you can send to each client.</p>
    <p class="row"><a class="btn" href="/login?signup=1">Monitor ${freeSites} sites free</a><a class="btn ghost" href="#check">Run a free check</a></p>
    <p class="muted small">No card needed. Nothing to install on client sites.</p>
  </div>
  <div class="card" id="check">
    <h3>Free instant check</h3>
    <p class="muted small">Domain expiry, SSL, indexing, email DNS and nameservers for any site.</p>
    <form method="get" action="/check"><div class="row"><input type="text" name="host" placeholder="example.com" required maxlength="200" aria-label="Domain"><button class="btn">Check</button></div></form>
  </div>
</section>

<h2 id="checks">Six silent failures, checked every day</h2>
<div class="grid">${CHECKS.map(([t, d]) => `<div class="card"><h3>${t}</h3><p class="muted small" style="margin:0">${d}</p></div>`).join("")}</div>

<h2>Why agencies get burned</h2>
<div class="grid">
  <div class="card"><h3>The renewal email went to an old inbox</h3><p class="muted small">Renewal notices go to whichever contact was on file when the domain was registered, often a former employee or a client who never reads them. When the domain lapses, the website <i>and</i> the client's email go down together.</p></div>
  <div class="card"><h3>Staging settings shipped to production</h3><p class="muted small">One deploy copies a staging <span class=kbd>robots.txt</span> or a "discourage search engines" setting into production. The site looks fine to everyone, and organic traffic falls for weeks before anyone connects the dots.</p></div>
  <div class="card"><h3>Auto-renew stopped quietly</h3><p class="muted small">Certificate auto-renewal breaks after a DNS move, a firewall rule or a hosting change. With certificate lifetimes falling toward 45 days, you have much less time to notice.</p></div>
</div>

<h2>How it works</h2>
<div class="grid">
  <div class="card"><h3>1. Paste your client domains</h3><p class="muted small">Bulk-add up to hundreds at once. No DNS changes, plugins or access needed.</p></div>
  <div class="card"><h3>2. We check daily</h3><p class="muted small">Problems are re-checked and confirmed before you are alerted by email, or in Slack or Discord.</p></div>
  <div class="card"><h3>3. Send clients their report</h3><p class="muted small">A shareable health report for every site, which shows clients what their care plan covers.</p></div>
</div>

<h2>Simple pricing</h2>
<div class="grid">${(["free", "freelancer", "agency", "studio"] as const).map((id) => `<div class="card plan${id === "agency" ? " hl" : ""}"><h3>${p[id].name}</h3><div class="price">$${p[id].priceCents / 100}<small>/mo</small></div><p class="muted small">${p[id].sites} sites · ${p[id].blurb}</p></div>`).join("")}</div>
<p><a href="/pricing">Compare plans →</a></p>

<h2>Questions</h2>
${FAQ.map(([q, a]) => `<details><summary>${esc(q)}</summary><p class="muted">${esc(a)}</p></details>`).join("")}
`);
}

export function pricingPage(env: Env, user: U, notice?: string): Response {
  const rows: [string, (id: keyof typeof PLANS) => string][] = [
    ["Sites monitored", (id) => String(PLANS[id].sites)],
    ["All six daily checks", () => "✓"],
    ["Email alerts", () => "✓"],
    ["Shareable client report links", () => "✓"],
    ["Monthly summary email", () => "✓"],
    ["Slack / Discord / webhook alerts", (id) => (PLANS[id].webhooks ? "✓" : "—")],
    ["White-label reports (your agency name)", (id) => (PLANS[id].whiteLabel ? "✓" : "—")],
  ];
  const ids = ["free", "freelancer", "agency", "studio"] as const;
  return page(env, { title: `Pricing — ${env.APP_NAME}`, user, canonical: "/pricing", description: `${env.APP_NAME} plans start free for 3 sites. Freelancer $9/mo for 25 sites, Agency $29/mo for 150 sites with white-label reports.` }, `
${notice ? `<div class="notice">${esc(notice)}</div>` : ""}
<h1>Pricing</h1>
<p class="lead">Less than one hour of billable time a month, and it covers your whole client portfolio. Cancel anytime.</p>
<div class="grid" style="margin-top:24px">
${ids.map((id) => `<div class="card plan${id === "agency" ? " hl" : ""}">
  <h3>${PLANS[id].name}${id === "agency" ? ' <span class="pill l-ok">Most popular</span>' : ""}</h3>
  <div class="price">$${PLANS[id].priceCents / 100}<small>/month</small></div>
  <p class="muted small">${PLANS[id].blurb}</p>
  <ul class="ticks small"><li>${PLANS[id].sites} sites</li><li>Daily checks + confirmed alerts</li><li>Client report links</li>${PLANS[id].webhooks ? "<li>Slack/Discord/webhook alerts</li>" : ""}${PLANS[id].whiteLabel ? "<li>White-label reports</li>" : ""}</ul>
  ${id === "free"
    ? `<a class="btn ghost" href="${user ? "/dashboard" : "/login?signup=1"}">${user ? "Go to dashboard" : "Start free"}</a>`
    : user
      ? `<form method="post" action="/billing/checkout"><input type="hidden" name="plan" value="${id}"><button class="btn">Choose ${PLANS[id].name}</button></form>`
      : `<a class="btn" href="/login?signup=1&plan=${id}">Choose ${PLANS[id].name}</a>`}
</div>`).join("")}
</div>
<h2>Compare</h2>
<div style="overflow-x:auto"><table><tr><th></th>${ids.map((id) => `<th>${PLANS[id].name}</th>`).join("")}</tr>
${rows.map(([label, f]) => `<tr><td>${label}</td>${ids.map((id) => `<td>${f(id)}</td>`).join("")}</tr>`).join("")}</table></div>
<p class="muted small">Prices in USD, billed monthly through Stripe. Applicable taxes may be added at checkout. Need more than 500 sites? <a href="/support">Contact us</a>.</p>
`);
}

export function checkResultPage(env: Env, user: U, host: string, results: CheckResult[] | null, error?: string): Response {
  const body = error
    ? `<div class="notice err">${esc(error)}</div>`
    : `<table><tr><th>Check</th><th>Status</th><th>Details</th></tr>${results!.map((r) => `<tr><td>${KIND_LABEL[r.kind]}</td><td>${pill(r.level)}</td><td>${esc(r.summary)}</td></tr>`).join("")}</table>`;
  return page(env, { title: `${host ? `${host} health check` : "Website health check"} — ${env.APP_NAME}`, user, noindex: true }, `
<h1>${host ? esc(host) : "Website health check"}</h1>
<form method="get" action="/check" style="margin:0 0 20px"><div class="row"><input type="text" name="host" value="${esc(host)}" placeholder="example.com" required maxlength="200"><button class="btn">Check</button></div></form>
${body}
${results ? `<div class="card" style="margin-top:24px"><h3>Get warned next time, automatically</h3><p class="muted">This was a one-time check. ${esc(env.APP_NAME)} can re-run it every day and email you before the domain, certificate or indexing breaks.</p><a class="btn" href="/login?signup=1&host=${encodeURIComponent(host)}">Monitor ${esc(host)} free</a></div>` : ""}
`);
}

export function loginPage(env: Env, o: { sent?: boolean; error?: string; signup?: boolean; plan?: string; host?: string; ref?: string }): Response {
  return page(env, { title: `${o.signup ? "Create your account" : "Log in"} — ${env.APP_NAME}`, noindex: true }, `
<div class="card" style="max-width:460px;margin:20px auto">
${o.sent
    ? `<h2 style="margin-top:0">Check your email</h2><p>We sent you a sign-in link. It expires in 30 minutes. If it doesn't arrive in a minute or two, check your spam folder.</p>`
    : `<h2 style="margin-top:0">${o.signup ? "Start monitoring free" : "Log in"}</h2>
<p class="muted">${o.signup ? "No password and no card. We'll email you a sign-in link." : "We'll email you a sign-in link."}</p>
${o.error ? `<div class="notice err">${esc(o.error)}</div>` : ""}
<form method="post" action="/login">
<label for="email">Work email</label><input id="email" type="email" name="email" required maxlength="200" autocomplete="email">
<input type="hidden" name="plan" value="${esc(o.plan || "")}"><input type="hidden" name="host" value="${esc(o.host || "")}"><input type="hidden" name="ref" value="${esc(o.ref || "")}">
<p style="display:none"><label>Leave empty<input type="text" name="website" tabindex="-1" autocomplete="off"></label></p>
<p><button class="btn" style="width:100%">Email me a sign-in link</button></p>
<p class="muted small">By continuing you agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.</p>
</form>`}
</div>`);
}

export function authConfirmPage(env: Env, token: string, next: string): Response {
  // A button (POST) instead of signing in on GET, because email security scanners open links automatically.
  return page(env, { title: `Sign in — ${env.APP_NAME}`, noindex: true }, `
<div class="card" style="max-width:460px;margin:20px auto;text-align:center">
<h2 style="margin-top:0">Sign in to ${esc(env.APP_NAME)}</h2>
<form method="post" action="/auth"><input type="hidden" name="token" value="${esc(token)}"><input type="hidden" name="next" value="${esc(next)}"><button class="btn">Continue</button></form>
</div>`);
}

export function supportPage(env: Env, user: U, o: { sent?: boolean; answer?: string | null; error?: string } = {}): Response {
  return page(env, { title: `Support — ${env.APP_NAME}`, user, canonical: "/support" }, `
<h1>Support</h1>
<p class="lead">Most answers are in the <a href="/docs">docs</a>. Otherwise send a message and we'll reply by email.</p>
${o.error ? `<div class="notice err">${esc(o.error)}</div>` : ""}
${o.sent ? `<div class="notice">Thanks, your message was received. A copy is on its way to your inbox.${o.answer ? "" : " We usually reply within one business day."}</div>${o.answer ? `<div class="card"><h3>This may answer your question right away</h3><p>${esc(o.answer)}</p></div>` : ""}` : `
<form method="post" action="/support" class="card" style="max-width:620px">
<label for="em">Your email</label><input id="em" type="email" name="email" required maxlength="200" value="${esc(user?.email || "")}">
<label for="msg">Message</label><textarea id="msg" name="message" required maxlength="4000"></textarea>
<p style="display:none"><label>Leave empty<input type="text" name="website" tabindex="-1" autocomplete="off"></label></p>
<p><button class="btn">Send</button></p></form>`}
`);
}

export const SUPPORT_ANSWERS: { keys: RegExp; answer: string }[] = [
  { keys: /cancel|unsubscribe.*plan|stop.*(billing|subscription)|refund/i, answer: "You can cancel anytime from Settings → Manage billing, which opens the Stripe billing portal. Your account moves to the Free plan at the end of the paid period. For refund requests, reply to this message and include your account email." },
  { keys: /invoice|receipt|vat|tax id|billing address/i, answer: "Invoices and receipts are in Settings → Manage billing (Stripe portal), where you can also add a tax ID or billing address." },
  { keys: /expir|whois|rdap|registr/i, answer: "Domain expiry comes from the registry's public RDAP record. Some registries (for example .de and some other country-code domains) do not publish expiry dates; for those we show 'registered' and still monitor status, DNS, SSL and indexing." },
  { keys: /ssl|certificate|https|tls/i, answer: "Certificate expiry is read from public Certificate Transparency logs, where every publicly trusted certificate is recorded. If a renewal is issued but not installed, our homepage check catches the broken HTTPS on the day the old certificate expires." },
  { keys: /noindex|robots|index|google|seo/i, answer: "The indexing check reads the homepage for a robots noindex meta tag or X-Robots-Tag header, and robots.txt for a rule that blocks the whole site. If the site is meant to be hidden (staging), pause monitoring for it on the site page." },
  { keys: /false|wrong|incorrect|not accurate|blip/i, answer: "Every problem is re-checked about 15 minutes later and only alerted if confirmed. If a result still looks wrong, open the site page and press 'Re-check now'. If it persists, reply with the domain and we'll investigate." },
  { keys: /slack|discord|webhook|teams/i, answer: "Paste a Slack or Discord incoming-webhook URL in Settings → Alerts (Freelancer plan and up). We post a JSON body with both 'text' and 'content' fields, which works with Slack, Discord and most automation tools." },
  { keys: /white.?label|brand|logo|agency name/i, answer: "On the Agency and Studio plans, set your agency name in Settings. Client report links then show your name instead of ours." },
  { keys: /login|sign.?in|link.*(expired|not work)|magic/i, answer: "Sign-in links expire after 30 minutes and work once. Request a new one at /login, and check your spam folder if it doesn't arrive." },
  { keys: /delete.*account|gdpr|data/i, answer: "You can delete your account and all monitoring data from Settings → Delete account. Deletion is immediate and permanent." },
];

export function autoAnswer(message: string): string | null {
  return SUPPORT_ANSWERS.find((a) => a.keys.test(message))?.answer ?? null;
}

export function docsPage(env: Env, user: U): Response {
  return page(env, { title: `Docs — ${env.APP_NAME}`, user, canonical: "/docs", description: `How ${env.APP_NAME} checks domain expiry, SSL certificates, indexing and email DNS, with alert rules and limitations.` }, `<article>
<h1>Documentation</h1>
<p class="lead">How each check works, when you are alerted, and what we do not cover.</p>
<h2>Getting started</h2>
<ol><li>Create an account with your email (no password).</li><li>Paste your domains on the dashboard: one per line, or separated by commas. <span class="kbd">https://</span> and paths are stripped automatically.</li><li>The first check runs within a few minutes. After that each site is checked about once a day.</li></ol>
<h2>Checks</h2>
<h3>Domain registration</h3><p>We look up the registered domain (for example <span class="kbd">example.co.uk</span> for <span class="kbd">shop.example.co.uk</span>) on the registry's RDAP server, found through the IANA bootstrap registry. Warning at 30 days, critical at 7 days, with reminders at 30, 14, 7, 3, 1 and 0 days. Registry statuses such as <i>redemption period</i>, <i>client hold</i>, <i>server hold</i> and <i>pending delete</i> are critical straight away.</p>
<h3>SSL certificate</h3><p>We read the newest valid certificate for the hostname from public Certificate Transparency logs (crt.sh, with Cert Spotter as a fallback). Thresholds scale with the certificate's lifetime: a warning when less than 25% (at most 21 days) is left, critical below 10% (at most 7 days). For a 90-day certificate that means a warning at 21 days, well after a normal auto-renewal at 30 days. A certificate that has been issued but not installed is caught by the homepage check once the old one expires.</p>
<h3>Homepage response</h3><p>A daily HTTPS request to the homepage, following redirects. Server errors, 4xx responses, connection or TLS failures and origin certificate errors are critical. This is not minute-by-minute uptime monitoring.</p>
<h3>Search engine indexing</h3><p>Critical when the homepage has a <span class="kbd">robots</span>/<span class="kbd">googlebot</span> meta tag with <span class="kbd">noindex</span> or <span class="kbd">none</span>, an <span class="kbd">X-Robots-Tag</span> noindex header, or when robots.txt blocks the whole site for Googlebot (or for all bots when there's no Googlebot group). A warning when the canonical URL points to a different domain.</p>
<h3>Nameservers</h3><p>We record the domain's NS records and alert once when they change (after seeing the change twice).</p>
<h3>Email DNS</h3><p>MX, SPF and DMARC for the registered domain. A warning when SPF is missing or duplicated, or when DMARC is missing on a domain that receives email. Critical when MX records that existed are removed. Any change to MX/SPF/DMARC is reported once.</p>
<h2>Alert rules</h2>
<ul><li>New problems are re-checked about 15 minutes later and alerted only if confirmed.</li><li>You get one alert per problem and severity, plus date reminders for expiries, and a "resolved" message when it clears.</li><li>When a data source is unavailable we keep the last known state and retry with backoff. Unknown results never trigger alerts.</li></ul>
<h2>Client reports</h2><p>Each site has a private report link (<span class="kbd">/r/…</span>) with an unguessable token, current status and 90-day history. Reports are not indexed by search engines. Regenerate the link from the site page to revoke access. Agency and Studio plans show your agency name.</p>
<h2>Webhooks</h2><p>Freelancer plans and up can post alerts to an HTTPS webhook. Body: <span class="kbd">{"text": "...", "content": "..."}</span>, which works with Slack and Discord incoming webhooks.</p>
<h2>Limits and honest caveats</h2><ul><li>Checks are daily, not real-time.</li><li>Some country-code registries do not publish expiry dates over RDAP.</li><li>Certificate expiry comes from public CT logs, not from a TLS handshake. Private or internal certificates are not covered.</li><li>We never log in to, modify or install anything on monitored sites.</li></ul>
<h2>API status</h2><p>System health: <a href="/health">/health</a></p>
</article>`);
}

export function legalPage(env: Env, user: U, kind: "terms" | "privacy"): Response {
  const n = esc(env.APP_NAME);
  const body = kind === "terms" ? `<h1>Terms of Service</h1>
<p>By using ${n} you agree to these terms.</p>
<h2>The service</h2><p>${n} runs automated checks against publicly available data about websites you add and notifies you about potential problems. Checks are best-effort and daily. ${n} does not guarantee that every problem will be detected or that alerts will arrive in time, and is not a substitute for renewing domains and certificates.</p>
<h2>Your responsibilities</h2><p>Only add websites you operate, manage, or are authorised to monitor. Do not use the service to harass, overload, or probe sites you have no relationship with. We may suspend accounts that abuse the service.</p>
<h2>Billing</h2><p>Paid plans renew monthly through Stripe until cancelled. You can cancel anytime from Settings, and the plan stays active until the end of the paid period. If you downgrade, sites above your new limit are paused.</p>
<h2>Liability</h2><p>The service is provided "as is". To the maximum extent permitted by law, our total liability is limited to the amount you paid in the 3 months before the claim. We are not liable for lost domains, revenue, or data.</p>
<h2>Changes</h2><p>We may update these terms. We will announce material changes by email at least 14 days in advance.</p>`
    : `<h1>Privacy Policy</h1>
<h2>What we store</h2><ul><li>Your email address, plan, and settings.</li><li>The domains you add, and check results about them (based on public data).</li><li>Billing is handled by Stripe. We store your Stripe customer ID, never card details.</li><li>Anonymous, cookie-less page analytics: page path and referring website. No IP addresses and no tracking cookies.</li><li>Support messages you send.</li></ul>
<h2>Cookies</h2><p>One strictly necessary session cookie, set only when you log in.</p>
<h2>Processors</h2><p>Cloudflare (hosting and database), Stripe (payments), Resend (email delivery).</p>
<h2>Your rights</h2><p>You can export your data by contacting support, and delete your account and all data instantly from Settings.</p>`;
  return page(env, { title: `${kind === "terms" ? "Terms" : "Privacy"} — ${env.APP_NAME}`, user, canonical: `/${kind}` }, `<article>${body}<p class="muted small">Last updated ${fmtDate(Date.UTC(2026, 11, 15))}.</p></article>`);
}
