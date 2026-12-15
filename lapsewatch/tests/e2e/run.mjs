// End-to-end test against `wrangler dev` + mock-server.mjs. See docs/TESTING.md.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
const APP = process.env.APP || "http://localhost:8787";
const MOCK = process.env.MOCK || "http://127.0.0.1:9999";
let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? "PASS" : "FAIL"} ${msg}`); if (!cond) failures++; };
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "lapsewatch", "--local", "--json", "--command", q], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))[0].results;
const jar = {};
async function req(path, { method = "GET", form, headers = {}, user } = {}) {
  const h = { origin: APP, ...headers };
  if (user && jar[user]) h.cookie = jar[user];
  const res = await fetch(APP + path, { method, headers: form ? { ...h, "content-type": "application/x-www-form-urlencoded" } : h, body: form ? new URLSearchParams(form).toString() : undefined, redirect: "manual" });
  const sc = res.headers.get("set-cookie");
  if (sc && user) { const m = sc.match(/lw_session=([^;]*)/); if (m) jar[user] = `lw_session=${m[1]}`; }
  return { status: res.status, location: res.headers.get("location"), body: await res.text(), headers: res.headers };
}
const cron = async () => { await fetch(`${APP}/cdn-cgi/handler/scheduled?cron=*+*+*+*+*`); await new Promise((r) => setTimeout(r, 1500)); };
const dueNow = () => sql("UPDATE sites SET next_check_at = 0");
async function login(email, extra = {}) {
  const r = await req("/login", { method: "POST", form: { email, ...extra } });
  ok(r.body.includes("Check your email"), `login email requested for ${email}`);
  const mail = sql(`SELECT body FROM outbox WHERE target='${email}' AND subject LIKE '%sign-in%' ORDER BY id DESC LIMIT 1`)[0];
  const link = JSON.parse(mail.body).text.match(/https?:\/\/\S+/)[0];
  const u = new URL(link);
  const confirm = await req(u.pathname + u.search);
  ok(confirm.body.includes("Continue"), "auth confirm page shows a button (scanner-safe)");
  const r2 = await req("/auth", { method: "POST", form: { token: u.searchParams.get("token"), next: u.searchParams.get("next") || "" }, user: email });
  ok(r2.status === 303 && !!jar[email], `signed in ${email} -> ${r2.location}`);
  const replay = await req("/auth", { method: "POST", form: { token: u.searchParams.get("token"), next: "" } });
  ok(replay.body.includes("expired or was already used"), "login token cannot be reused");
  return r2;
}

// 1. Public pages
for (const p of ["/", "/pricing", "/docs", "/guides", "/guides/accidental-noindex-robots-txt", "/support", "/terms", "/privacy", "/robots.txt", "/sitemap.xml", "/favicon.svg", "/og.svg"]) {
  const r = await req(p);
  ok(r.status === 200, `GET ${p} -> ${r.status}`);
}
ok((await req("/")).headers.get("content-security-policy")?.includes("frame-ancestors 'none'"), "security headers present");
ok((await req("/nope")).status === 404, "404 page");

// 2. Free instant check
let r = await req("/check?host=https://good.com/page");
ok(r.body.includes("good.com") && (r.body.match(/l-ok/g) || []).length >= 6, "free check good.com: all OK");
r = await req("/check?host=staging.com");
ok(r.body.includes("robots.txt blocks the entire site"), "free check staging.com: robots block detected");
r = await req("/check?host=expiring.com");
ok(/expiring\.com expires in \d day/.test(r.body) && r.body.includes("SSL certificate for expiring.com expires in"), "free check expiring.com: domain + SSL critical");
r = await req("/check?host=localhost");
ok(r.body.includes("doesn&#39;t look like a public domain"), "free check rejects localhost");

// 3. CSRF and auth guards
r = await req("/login", { method: "POST", form: { email: "x@y.com" }, headers: { origin: "https://evil.example" } });
ok(r.status === 403, "cross-origin POST blocked");
ok((await req("/dashboard")).location === "/login", "dashboard requires login");

// 4. Signup with a host from the free check
const A = "agency@client.dev";
r = await login(A, { host: "good.com" });
ok(r.location.startsWith("/dashboard?added=good.com"), "host from free check added on signup");
r = await req("/sites", { method: "POST", form: { hosts: "expiring.com, staging.com\nbad host!\nlocalhost\nextra-one.com\ngood.com" }, user: A });
ok(r.body.includes("Added 2 site(s)") && r.body.includes("not added: your plan&#39;s site limit"), "bulk add respects 3-site free limit and skips invalid");

// 5. Cron: first pass finds problems, second pass confirms and alerts
await cron();
let sites = sql("SELECT host, status FROM sites ORDER BY host");
ok(sites.length === 3 && sites.every((s) => s.status !== "pending"), `cron checked sites: ${JSON.stringify(sites)}`);
ok(sql(`SELECT COUNT(*) AS n FROM outbox WHERE target='${A}' AND subject NOT LIKE '%sign-in%'`)[0].n === 0, "no alert before confirmation");
dueNow(); await cron(); await cron();
const alerts = sql(`SELECT subject FROM outbox WHERE target='${A}' AND subject NOT LIKE '%sign-in%'`);
ok(alerts.some((a) => a.subject.includes("expiring.com")) && alerts.some((a) => a.subject.includes("staging.com")), `confirmed alerts queued: ${alerts.map((a) => a.subject).join(" | ")}`);
ok(!alerts.some((a) => a.subject.includes("good.com")), "no alert for healthy site");
const before = alerts.length;
dueNow(); await cron();
ok(sql(`SELECT COUNT(*) AS n FROM outbox WHERE target='${A}' AND subject NOT LIKE '%sign-in%'`)[0].n === before, "no duplicate alerts on later runs");

// 6. Regressions on a healthy site: noindex appears, MX removed
await fetch(`${MOCK}/__set?goodNoindex=1&goodMx=0`);
dueNow(); await cron(); dueNow(); await cron();
const goodAlerts = sql(`SELECT subject, body FROM outbox WHERE target='${A}' AND subject LIKE '%good.com%'`);
const allText = goodAlerts.map((a) => JSON.parse(a.body).text).join("\n");
ok(allText.includes("noindex"), "noindex regression alerted");
ok(allText.includes("MX records were removed"), "MX removal alerted");
await fetch(`${MOCK}/__set?goodNoindex=0`);
dueNow(); await cron();
ok(sql(`SELECT body FROM outbox WHERE target='${A}' AND subject LIKE '%good.com%' ORDER BY id DESC LIMIT 1`).some((a) => JSON.parse(a.body).text.includes("Resolved")), "recovery alert sent when noindex removed");

// 7. Delivery: outbox delivered (dev mode logs emails)
ok(sql("SELECT COUNT(*) AS n FROM outbox WHERE status='pending'")[0].n < 10, "outbox is being drained");

// 8. Dashboard, site page, report
r = await req("/dashboard", { user: A });
ok(r.body.includes("expiring.com") && r.body.includes("Critical"), "dashboard lists sites with status");
const site = sql("SELECT id, report_token FROM sites WHERE host='staging.com'")[0];
r = await req(`/sites/${site.id}`, { user: A });
ok(r.body.includes("Search engine indexing") && r.body.includes("History"), "site detail page");
r = await req(`/r/${site.report_token}`);
ok(r.status === 200 && r.body.includes("Website health report") && r.body.includes("Monitoring by"), "public client report with referral footer");
ok(r.body.includes("robots.txt blocks the entire site") && !r.body.includes("No incidents"), "report history lists the confirmed incident");
ok(r.headers.get("x-robots-tag")?.includes("noindex"), "report not indexable");
ok((await req("/r/doesnotexist123")).status === 404, "bad report token 404");
const B = "other@agency.dev"; await login(B);
ok((await req(`/sites/${site.id}`, { user: B })).status === 404, "other users cannot see the site");

// 9. Billing: checkout + webhook
r = await req("/billing/checkout", { method: "POST", form: { plan: "agency" }, user: A });
ok(r.status === 303 && r.location.startsWith("https://checkout.stripe.com/"), "checkout redirects to Stripe");
const sent = await (await fetch(`${MOCK}/__stripe`)).json();
const uid = sql(`SELECT id FROM users WHERE email='${A}'`)[0].id;
ok(sent.at(-1)?.["line_items[0][price]"] === "price_ag1" && sent.at(-1)?.client_reference_id === String(uid), "checkout session has right price and user");
async function webhook(event, secret = "whsec_mock") {
  const payload = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
  return fetch(`${APP}/stripe/webhook`, { method: "POST", headers: { "stripe-signature": `t=${t},v1=${sig}`, "content-type": "application/json" }, body: payload });
}
ok((await webhook({ type: "invoice.paid", data: { object: {} } }, "wrong")).status === 400, "webhook rejects bad signature");
await webhook({ type: "checkout.session.completed", data: { object: { customer: "cus_1", subscription: "sub_1", client_reference_id: String(uid) } } });
await webhook({ type: "customer.subscription.updated", data: { object: { id: "sub_1", customer: "cus_1", status: "active", items: { data: [{ price: { id: "price_ag1" } }] } } } });
await webhook({ type: "invoice.paid", data: { object: { id: "in_1", amount_paid: 2900, customer: "cus_1", number: "INV-1" } } });
await webhook({ type: "invoice.paid", data: { object: { id: "in_1", amount_paid: 2900, customer: "cus_1", number: "INV-1" } } });
const u = sql(`SELECT plan, stripe_customer_id FROM users WHERE id=${uid}`)[0];
ok(u.plan === "agency" && u.stripe_customer_id === "cus_1", "subscription webhook upgrades plan");
ok(sql("SELECT COUNT(*) AS n FROM ledger WHERE kind='revenue'")[0].n === 1, "revenue recorded once (idempotent)");
ok(sql("SELECT COUNT(*) AS n FROM sites WHERE paused=1")[0].n === 0, "no paused sites on agency plan");
r = await req("/sites", { method: "POST", form: { hosts: "extra-one.com" }, user: A });
ok(r.body.includes("Added 1 site(s)"), "can add more sites after upgrade");

// 10. White-label + webhook settings
r = await req("/settings", { method: "POST", form: { alerts_enabled: "1", monthly_report: "1", brand_name: "Acme Web Studio", alert_webhook: "http://insecure.example.com/hook" }, user: A });
ok(r.body.includes("public https:// URL"), "rejects non-https webhook");
await req("/settings", { method: "POST", form: { alerts_enabled: "1", monthly_report: "1", brand_name: "Acme Web Studio", alert_webhook: "" }, user: A });
r = await req(`/r/${site.report_token}`);
ok(r.body.includes("Acme Web Studio") && !r.body.includes("Monitoring by"), "white-label report");

// 11. Downgrade pauses extra sites
await webhook({ type: "customer.subscription.deleted", data: { object: { id: "sub_1", customer: "cus_1", status: "canceled", items: { data: [{ price: { id: "price_ag1" } }] } } } });
ok(sql(`SELECT plan FROM users WHERE id=${uid}`)[0].plan === "free", "cancellation downgrades to free");
ok(sql("SELECT COUNT(*) AS n FROM sites WHERE paused=1")[0].n === 1, "sites over the free limit are paused");

// 12. Support automation
r = await req("/support", { method: "POST", form: { email: "q@x.dev", message: "How do I cancel my plan?" } });
ok(r.body.includes("This may answer your question") && r.body.includes("Settings"), "support auto-answer shown");
ok(sql("SELECT COUNT(*) AS n FROM outbox WHERE target='admin@owner.dev' AND subject LIKE '%support%'")[0].n === 1, "support message forwarded to owner");

// 13. Health + admin
r = await req("/health");
ok(r.status === 200 && JSON.parse(r.body).ok === true, `health endpoint: ${r.body.replace(/\s+/g, " ").slice(0, 120)}`);
ok((await req("/admin", { user: A })).status === 404, "admin hidden from normal users");
await login("admin@owner.dev");
r = await req("/admin", { user: "admin@owner.dev" });
ok(r.body.includes("Funnel") && r.body.includes("$29.00"), "admin dashboard shows funnel and revenue");
await req("/admin/expense", { method: "POST", form: { description: "Domain", amount: "10.44" }, user: "admin@owner.dev" });
ok(sql("SELECT amount_cents FROM ledger WHERE kind='expense'")[0]?.amount_cents === 1044, "expense recorded");

// 14. Rate limit on free checks
let limited = false;
for (let i = 0; i < 12; i++) { const x = await req("/check?host=good.com"); if (x.body.includes("lot of checks")) limited = true; }
ok(limited, "free check is rate limited");

// 15. Account deletion
await req("/account/delete", { method: "POST", user: B });
ok(sql(`SELECT COUNT(*) AS n FROM users WHERE email='${B}'`)[0].n === 0, "account deletion removes user");

console.log(failures ? `\n${failures} FAILED` : "\nALL E2E CHECKS PASSED");
process.exit(failures ? 1 : 0);
