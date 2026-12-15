import type { Env, PlanId } from "../env";
import { PLANS } from "../env";
import type { User } from "../auth";
import { esc, fmtDate } from "../util";
import { page, pill } from "./layout";
import { KIND_LABEL } from "../checks/types";
import { siteLimit } from "../sites";

const ORDER = ["domain", "ssl", "http", "indexing", "email", "dns"];
const ago = (ts: number | null) => {
  if (!ts) return "not yet";
  const m = Math.round((Date.now() - ts) / 60000);
  return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export async function dashboardPage(env: Env, user: User, notice?: string): Promise<Response> {
  const sites = await env.DB.prepare("SELECT * FROM sites WHERE user_id = ? ORDER BY CASE status WHEN 'critical' THEN 0 WHEN 'warn' THEN 1 WHEN 'unknown' THEN 2 WHEN 'pending' THEN 3 ELSE 4 END, host").bind(user.id).all<any>();
  const states = await env.DB.prepare("SELECT c.site_id, c.kind, c.level, c.summary FROM check_state c JOIN sites s ON s.id = c.site_id WHERE s.user_id = ?").bind(user.id).all<any>();
  const by = new Map<number, Map<string, any>>();
  for (const s of states.results) { if (!by.has(s.site_id)) by.set(s.site_id, new Map()); by.get(s.site_id)!.set(s.kind, s); }
  const limit = siteLimit(user.plan, user.bonus_sites);
  const plan = PLANS[user.plan as PlanId] ?? PLANS.free;
  const counts = { critical: 0, warn: 0, ok: 0 } as Record<string, number>;
  for (const s of sites.results) if (s.status in counts) counts[s.status]++;
  const issues = (id: number) => ORDER.map((k) => by.get(id)?.get(k)).filter((c) => c && (c.level === "warn" || c.level === "critical"));
  return page(env, { title: `Dashboard — ${env.APP_NAME}`, user, noindex: true }, `
${notice ? `<div class="notice">${esc(notice)}</div>` : ""}
<div class="row" style="justify-content:space-between"><h1 style="font-size:32px;margin:0">Your sites</h1>
<span class="muted small">${plan.name} plan · ${sites.results.length}/${limit} sites ${user.plan === "free" || sites.results.length >= limit * 0.8 ? `· <a href="/pricing">Upgrade</a>` : ""}</span></div>
<div class="grid" style="margin:18px 0">
 <div class="card"><div class="muted small">Critical</div><div class="price" style="color:var(--crit)">${counts.critical}</div></div>
 <div class="card"><div class="muted small">Warnings</div><div class="price" style="color:var(--warn)">${counts.warn}</div></div>
 <div class="card"><div class="muted small">Healthy</div><div class="price" style="color:var(--ok)">${counts.ok}</div></div>
</div>
<form method="post" action="/sites" class="card" style="margin-bottom:20px">
 <label for="hosts" style="margin-top:0">Add sites</label>
 <textarea id="hosts" name="hosts" placeholder="client-one.com&#10;https://www.client-two.co.uk&#10;shop.client-three.com" required maxlength="40000"></textarea>
 <p class="row" style="margin-bottom:0"><button class="btn">Add sites</button><span class="muted small">One per line or comma-separated. The first check runs within a few minutes.</span></p>
</form>
${sites.results.length ? `<div style="overflow-x:auto"><table><tr><th>Site</th><th>Status</th><th>Issues</th><th>Last check</th></tr>
${sites.results.map((s: any) => `<tr><td><a href="/sites/${s.id}"><b>${esc(s.host)}</b></a>${s.label ? `<div class="muted small">${esc(s.label)}</div>` : ""}</td>
<td>${s.paused ? '<span class="pill l-unknown">Paused</span>' : pill(s.status)}</td>
<td class="small">${issues(s.id).map((c: any) => `<div>${pill(c.level)} ${esc(c.summary)}</div>`).join("") || '<span class="muted">—</span>'}</td>
<td class="small muted">${ago(s.last_checked_at)}</td></tr>`).join("")}</table></div>` : `<p class="muted">No sites yet. Add your first client domains above.</p>`}
<div class="card" style="margin-top:24px"><h3>Refer another agency, get 5 extra sites</h3><p class="muted small">When someone signs up with your link and starts a paid plan, you get 5 more sites on your current plan, permanently.</p><input type="text" readonly value="${esc(env.APP_URL)}/?ref=${esc(user.ref_code)}" onclick="this.select()"><p class="muted small">Bonus sites earned: ${user.bonus_sites}</p></div>
`);
}

export async function sitePage(env: Env, user: User, siteId: number, notice?: string): Promise<Response | null> {
  const s = await env.DB.prepare("SELECT * FROM sites WHERE id = ? AND user_id = ?").bind(siteId, user.id).first<any>();
  if (!s) return null;
  const states = await env.DB.prepare("SELECT * FROM check_state WHERE site_id = ?").bind(siteId).all<any>();
  const events = await env.DB.prepare("SELECT * FROM events WHERE site_id = ? ORDER BY at DESC LIMIT 50").bind(siteId).all<any>();
  const by = new Map(states.results.map((r: any) => [r.kind, r]));
  return page(env, { title: `${s.host} — ${env.APP_NAME}`, user, noindex: true }, `
${notice ? `<div class="notice">${esc(notice)}</div>` : ""}
<p class="small"><a href="/dashboard">← All sites</a></p>
<div class="row" style="justify-content:space-between"><h1 style="font-size:32px;margin:0">${esc(s.host)} ${s.paused ? '<span class="pill l-unknown">Paused</span>' : pill(s.status)}</h1>
<form method="post" action="/sites/${s.id}/recheck"><button class="btn ghost small">Re-check now</button></form></div>
<p class="muted small">Last checked ${ago(s.last_checked_at)} · next check ${s.paused ? "paused" : s.next_check_at <= Date.now() ? "within a few minutes" : fmtDate(s.next_check_at)}</p>
<table><tr><th>Check</th><th>Status</th><th>Details</th></tr>
${ORDER.map((k) => { const c: any = by.get(k); return `<tr><td>${KIND_LABEL[k as keyof typeof KIND_LABEL]}</td><td>${c ? pill(c.level) : pill("pending")}</td><td class="small">${c ? esc(c.summary) : "Waiting for the first check"}</td></tr>`; }).join("")}
</table>
<div class="grid" style="margin-top:20px">
<div class="card"><h3>Client report</h3><p class="muted small">A private link you can share with the client. Not indexed by search engines.</p>
<input type="text" readonly value="${esc(env.APP_URL)}/r/${esc(s.report_token)}" onclick="this.select()">
<p class="row"><a class="btn small" href="/r/${esc(s.report_token)}" target="_blank" rel="noopener">Open report</a>
<form method="post" action="/sites/${s.id}/rotate" style="margin:0"><button class="btn ghost small">Regenerate link</button></form></p></div>
<div class="card"><h3>Settings</h3>
<form method="post" action="/sites/${s.id}/label"><label for="lb" style="margin-top:0">Label (e.g. client name)</label><div class="row"><input id="lb" type="text" name="label" maxlength="80" value="${esc(s.label || "")}"><button class="btn small">Save</button></div></form>
<div class="row" style="margin-top:14px"><form method="post" action="/sites/${s.id}/pause"><button class="btn ghost small">${s.paused ? "Resume monitoring" : "Pause monitoring"}</button></form>
<form method="post" action="/sites/${s.id}/delete" onsubmit="return confirm('Remove ${esc(s.host)} and its history?')"><button class="btn danger small">Remove site</button></form></div></div>
</div>
<h2 style="font-size:22px">History</h2>
${events.results.length ? `<table>${events.results.map((e: any) => `<tr><td class="small muted" style="white-space:nowrap">${fmtDate(e.at)}</td><td>${pill(e.level)}</td><td class="small">${esc(e.message)}</td></tr>`).join("")}</table>` : '<p class="muted">No status changes yet.</p>'}
`);
}

export async function reportPage(env: Env, token: string): Promise<Response | null> {
  if (!/^[A-Za-z0-9_-]{10,40}$/.test(token)) return null;
  const s = await env.DB.prepare("SELECT s.*, u.brand_name, u.plan FROM sites s JOIN users u ON u.id = s.user_id WHERE s.report_token = ?").bind(token).first<any>();
  if (!s) return null;
  const states = await env.DB.prepare("SELECT * FROM check_state WHERE site_id = ?").bind(s.id).all<any>();
  const events = await env.DB.prepare("SELECT * FROM events WHERE site_id = ? AND at > ? ORDER BY at DESC LIMIT 40").bind(s.id, Date.now() - 90 * 86_400_000).all<any>();
  const by = new Map(states.results.map((r: any) => [r.kind, r]));
  const wl = PLANS[s.plan as PlanId]?.whiteLabel && s.brand_name;
  const brand = wl ? s.brand_name : null;
  const okCount = states.results.filter((r: any) => r.level === "ok").length;
  return page(env, { title: `Website health report: ${s.host}`, noindex: true, brand, bare: true }, `
<p class="muted small">Website health report · generated ${fmtDate(Date.now())}</p>
<h1 style="font-size:34px">${esc(s.label || s.host)} ${pill(s.status)}</h1>
<p class="lead">${okCount} of ${ORDER.length} checks passing. ${s.status === "ok" ? "No action needed." : s.status === "critical" ? "Action needed: see the items marked Critical below." : "Some items need attention."}</p>
<table><tr><th>Check</th><th>Status</th><th>Details</th></tr>
${ORDER.map((k) => { const c: any = by.get(k); return `<tr><td>${KIND_LABEL[k as keyof typeof KIND_LABEL]}</td><td>${c ? pill(c.level) : pill("pending")}</td><td class="small">${c ? esc(c.summary) : "Pending"}</td></tr>`; }).join("")}
</table>
<h2 style="font-size:22px">Last 90 days</h2>
${events.results.length ? `<table>${events.results.map((e: any) => `<tr><td class="small muted" style="white-space:nowrap">${fmtDate(e.at)}</td><td>${pill(e.level)}</td><td class="small">${esc(e.message)}</td></tr>`).join("")}</table>` : '<p class="muted">No incidents in the last 90 days.</p>'}
<p class="muted small" style="margin-top:30px">Checked daily: domain registration, SSL certificate, homepage response, search engine indexing, nameservers and email DNS.${brand ? "" : ` Monitoring by <a href="${esc(env.APP_URL)}/?utm_source=report">${esc(env.APP_NAME)}</a>.`}</p>
`);
}

export function settingsPage(env: Env, user: User, notice?: string): Response {
  const plan = PLANS[user.plan as PlanId] ?? PLANS.free;
  return page(env, { title: `Settings — ${env.APP_NAME}`, user, noindex: true }, `
${notice ? `<div class="notice">${esc(notice)}</div>` : ""}
<h1 style="font-size:32px">Settings</h1>
<div class="grid">
<div class="card"><h3>Plan & billing</h3><p>${plan.name} · ${siteLimit(user.plan, user.bonus_sites)} sites${user.plan_status !== "active" && user.plan !== "free" ? ` · <b>${esc(user.plan_status)}</b>` : ""}</p>
<p class="row"><a class="btn small" href="/pricing">Change plan</a>${user.stripe_customer_id ? `<form method="post" action="/billing/portal" style="margin:0"><button class="btn ghost small">Manage billing & invoices</button></form>` : ""}</p></div>
<div class="card"><h3>Account</h3><p class="small">${esc(user.email)}</p><p class="muted small">Member since ${fmtDate(user.created_at)}</p></div>
</div>
<form method="post" action="/settings" class="card" style="margin-top:16px">
<h3>Alerts & reports</h3>
<label><input type="checkbox" name="alerts_enabled" value="1" ${user.alerts_enabled ? "checked" : ""}> Email me when a problem is confirmed or resolved</label>
<label><input type="checkbox" name="monthly_report" value="1" ${user.monthly_report ? "checked" : ""}> Send me a monthly summary with client report links</label>
<label for="wh">Slack / Discord webhook URL ${plan.webhooks ? "" : '<span class="muted small">(Freelancer plan and up)</span>'}</label>
<input id="wh" type="url" name="alert_webhook" maxlength="500" placeholder="https://hooks.slack.com/services/…" value="${esc(user.alert_webhook || "")}" ${plan.webhooks ? "" : "disabled"}>
<label for="bn">Agency name on client reports ${plan.whiteLabel ? "" : '<span class="muted small">(Agency plan and up)</span>'}</label>
<input id="bn" type="text" name="brand_name" maxlength="60" value="${esc(user.brand_name || "")}" ${plan.whiteLabel ? "" : "disabled"}>
<p><button class="btn">Save settings</button></p>
</form>
<form method="post" action="/account/delete" class="card" style="margin-top:16px" onsubmit="return confirm('Delete your account, all sites and history permanently? Active subscriptions are cancelled.')">
<h3>Delete account</h3><p class="muted small">Removes your account, sites, history and report links immediately. Any active subscription is cancelled.</p>
<button class="btn danger small">Delete my account</button></form>
`);
}
