import type { Env, PlanId } from "../env";
import { PLANS } from "../env";
import { esc, fmtMoney, fmtDate, DAY } from "../util";
import { page } from "./layout";
import { healthSnapshot } from "../monitor";

export async function adminMetrics(env: Env) {
  const since = Date.now() - 30 * DAY;
  const q = async (sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).first<{ n: number }>())?.n ?? 0;
  const funnel = {
    pageviews: await q("SELECT COUNT(*) AS n FROM analytics WHERE name='pageview' AND at > ?", since),
    freeChecks: await q("SELECT COUNT(*) AS n FROM analytics WHERE name='free_check' AND at > ?", since),
    signups: await q("SELECT COUNT(*) AS n FROM analytics WHERE name='signup' AND at > ?", since),
    activated: await q("SELECT COUNT(DISTINCT user_id) AS n FROM analytics WHERE name='sites_added' AND at > ?", since),
    checkoutStarts: await q("SELECT COUNT(*) AS n FROM analytics WHERE name='checkout_start' AND at > ?", since),
    subscribed: await q("SELECT COUNT(*) AS n FROM analytics WHERE name='subscribed' AND at > ?", since),
    downgraded: await q("SELECT COUNT(*) AS n FROM analytics WHERE name='downgraded' AND at > ?", since),
  };
  const plans = await env.DB.prepare("SELECT plan, COUNT(*) AS n FROM users GROUP BY plan").all<{ plan: string; n: number }>();
  const mrr = plans.results.reduce((a, p) => a + (PLANS[p.plan as PlanId]?.priceCents ?? 0) * p.n, 0);
  const revenue30 = await q("SELECT COALESCE(SUM(amount_cents),0) AS n FROM ledger WHERE kind IN ('revenue','refund') AND at > ?", since);
  const expenses30 = await q("SELECT COALESCE(SUM(amount_cents),0) AS n FROM ledger WHERE kind='expense' AND at > ?", since);
  const revenueAll = await q("SELECT COALESCE(SUM(amount_cents),0) AS n FROM ledger WHERE kind IN ('revenue','refund')");
  const expensesAll = await q("SELECT COALESCE(SUM(amount_cents),0) AS n FROM ledger WHERE kind='expense'");
  const users = await q("SELECT COUNT(*) AS n FROM users");
  const sites = await q("SELECT COUNT(*) AS n FROM sites");
  const referrers = await env.DB.prepare("SELECT ref, COUNT(*) AS n FROM analytics WHERE name='pageview' AND ref IS NOT NULL AND at > ? GROUP BY ref ORDER BY n DESC LIMIT 10").bind(since).all<{ ref: string; n: number }>();
  const topPages = await env.DB.prepare("SELECT path, COUNT(*) AS n FROM analytics WHERE name='pageview' AND at > ? GROUP BY path ORDER BY n DESC LIMIT 10").bind(since).all<{ path: string; n: number }>();
  return { funnel, plans: plans.results, mrr, revenue30, expenses30, revenueAll, expensesAll, users, sites, referrers: referrers.results, topPages: topPages.results };
}

/** Rule-based suggestions from the funnel, so the owner knows where to focus. */
export function suggestions(m: Awaited<ReturnType<typeof adminMetrics>>): string[] {
  const f = m.funnel;
  const out: string[] = [];
  const rate = (a: number, b: number) => (b ? a / b : 0);
  if (f.pageviews < 300) out.push("Traffic is the bottleneck (<300 visits in 30 days). Publish the launch posts in /marketing, submit to the directories listed there, and answer relevant questions surfaced by the prospect digest.");
  if (f.pageviews >= 300 && rate(f.signups + f.freeChecks, f.pageviews) < 0.03) out.push("Fewer than 3% of visitors try the product. Test a sharper homepage headline, or move the free check higher.");
  if (f.freeChecks >= 20 && rate(f.signups, f.freeChecks) < 0.1) out.push("Free checks are not turning into signups (<10%). Make the 'Monitor this site free' call to action on the check result page more prominent.");
  if (f.signups >= 10 && rate(f.activated, f.signups) < 0.5) out.push("Under half of signups add a site. Consider a welcome email that links straight to the add-sites box.");
  if (f.checkoutStarts >= 5 && rate(f.subscribed, f.checkoutStarts) < 0.3) out.push("Checkout abandonment is high. Review the Stripe checkout settings, currency and tax display.");
  if (f.signups >= 20 && f.checkoutStarts === 0) out.push("Signups never start checkout. Free users may not be hitting the 3-site limit; consider adding the limit prompt to the dashboard.");
  if (f.downgraded > f.subscribed && f.subscribed > 0) out.push("More downgrades than upgrades this month. Read support messages for churn reasons.");
  if (!out.length) out.push("No obvious funnel problems. Keep distributing.");
  return out;
}

export async function adminPage(env: Env, user: { email: string }, notice?: string): Promise<Response> {
  const m = await adminMetrics(env);
  const h = await healthSnapshot(env);
  const f = m.funnel;
  const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : "—");
  const support = await env.DB.prepare("SELECT * FROM support_messages ORDER BY at DESC LIMIT 15").all<any>();
  const ledger = await env.DB.prepare("SELECT * FROM ledger ORDER BY at DESC LIMIT 20").all<any>();
  const failed = await env.DB.prepare("SELECT id, channel, target, last_error, attempts FROM outbox WHERE status='failed' ORDER BY id DESC LIMIT 10").all<any>();
  return page(env, { title: `Admin — ${env.APP_NAME}`, user, noindex: true }, `
${notice ? `<div class="notice">${esc(notice)}</div>` : ""}
<h1 style="font-size:32px">Admin</h1>
<div class="notice ${h.ok ? "" : "err"}"><b>System ${h.ok ? "healthy" : "needs attention"}</b> · last cron ${h.cronAgeMin ?? "never"} min ago · ${h.overdue} overdue sites · ${h.pendingOutbox} queued messages · ${h.failedOutbox} failed (24h)${h.problems.length ? `<ul>${h.problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}</div>
<div class="grid">
<div class="card"><div class="muted small">MRR (plan list prices)</div><div class="price">${fmtMoney(m.mrr)}</div></div>
<div class="card"><div class="muted small">Collected, 30 days</div><div class="price">${fmtMoney(m.revenue30)}</div><div class="muted small">expenses ${fmtMoney(m.expenses30)}</div></div>
<div class="card"><div class="muted small">All-time profit</div><div class="price">${fmtMoney(m.revenueAll - m.expensesAll)}</div><div class="muted small">rev ${fmtMoney(m.revenueAll)} · exp ${fmtMoney(m.expensesAll)}</div></div>
<div class="card"><div class="muted small">Users / sites</div><div class="price">${m.users} / ${m.sites}</div><div class="muted small">${m.plans.map((p) => `${esc(p.plan)}: ${p.n}`).join(" · ")}</div></div>
</div>
<h2 style="font-size:22px">Funnel (30 days)</h2>
<table><tr><th>Step</th><th>Count</th><th>Conversion from previous</th></tr>
<tr><td>Page views</td><td>${f.pageviews}</td><td>—</td></tr>
<tr><td>Free checks</td><td>${f.freeChecks}</td><td>${pct(f.freeChecks, f.pageviews)}</td></tr>
<tr><td>Signups</td><td>${f.signups}</td><td>${pct(f.signups, f.pageviews)} of views</td></tr>
<tr><td>Activated (added sites)</td><td>${f.activated}</td><td>${pct(f.activated, f.signups)}</td></tr>
<tr><td>Checkout started</td><td>${f.checkoutStarts}</td><td>${pct(f.checkoutStarts, f.activated)}</td></tr>
<tr><td>Paid upgrades</td><td>${f.subscribed}</td><td>${pct(f.subscribed, f.checkoutStarts)}</td></tr>
<tr><td>Downgrades/cancels</td><td>${f.downgraded}</td><td>—</td></tr></table>
<h2 style="font-size:22px">Suggested focus</h2><ul>${suggestions(m).map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
<div class="grid"><div><h2 style="font-size:22px">Top referrers</h2><table>${m.referrers.map((r) => `<tr><td>${esc(r.ref)}</td><td>${r.n}</td></tr>`).join("") || "<tr><td class=muted>none yet</td></tr>"}</table></div>
<div><h2 style="font-size:22px">Top pages</h2><table>${m.topPages.map((r) => `<tr><td>${esc(r.path)}</td><td>${r.n}</td></tr>`).join("") || "<tr><td class=muted>none yet</td></tr>"}</table></div></div>
<h2 style="font-size:22px">Ledger</h2>
<form method="post" action="/admin/expense" class="row card" style="margin-bottom:12px"><input type="text" name="description" placeholder="Expense, e.g. domain renewal" required maxlength="120"><input type="text" name="amount" placeholder="12.00" required maxlength="12" style="max-width:120px;flex:0"><button class="btn small">Add expense</button></form>
<table>${ledger.results.map((l: any) => `<tr><td class="small muted">${fmtDate(l.at)}</td><td>${esc(l.kind)}</td><td>${fmtMoney(l.kind === "expense" ? -l.amount_cents : l.amount_cents)}</td><td class="small">${esc(l.description)}</td></tr>`).join("") || "<tr><td class=muted>No entries yet</td></tr>"}</table>
<h2 style="font-size:22px">Support inbox</h2>
<table>${support.results.map((s: any) => `<tr><td class="small muted">${fmtDate(s.at)}</td><td class="small"><a href="mailto:${esc(s.email)}">${esc(s.email)}</a></td><td class="small">${esc(s.message.slice(0, 400))}${s.auto_answer ? `<div class="muted">Auto-answered</div>` : ""}</td></tr>`).join("") || "<tr><td class=muted>No messages</td></tr>"}</table>
${failed.results.length ? `<h2 style="font-size:22px">Failed deliveries</h2><table>${failed.results.map((o: any) => `<tr><td>${esc(o.channel)}</td><td class="small">${esc(o.target)}</td><td class="small">${esc(o.last_error)}</td></tr>`).join("")}</table>` : ""}
`);
}
