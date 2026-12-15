import type { Env, PlanId } from "./env";
import { PLANS } from "./env";
import { checkDomain } from "./checks/domain";
import { checkDns } from "./checks/dns";
import { checkSsl } from "./checks/ssl";
import { checkHttp } from "./checks/http";
import type { CheckResult, Level } from "./checks/types";
import { KIND_LABEL, LEVEL_RANK } from "./checks/types";
import { enqueueEmail, enqueueWebhook, deliverOutbox } from "./outbox";
import { registrableDomain, now, MINUTE, HOUR, DAY, esc } from "./util";

export async function runAllChecks(env: Env, host: string): Promise<CheckResult[]> {
  const domain = registrableDomain(host);
  const settle = async <T>(p: Promise<T>, fallback: T): Promise<T> => { try { return await p; } catch { return fallback; } };
  const unknown = (kind: CheckResult["kind"]): CheckResult => ({ kind, level: "unknown", summary: "Check failed unexpectedly; will retry", data: {} });
  const [d, dns, ssl, http] = await Promise.all([
    settle(checkDomain(env, domain), unknown("domain")),
    settle(checkDns(env, domain), [unknown("dns"), unknown("email")]),
    settle(checkSsl(env, host), unknown("ssl")),
    settle(checkHttp(env, host), [unknown("http"), unknown("indexing")]),
  ]);
  return [d, ...dns, ssl, ...http];
}

/** Bucket for repeat reminders on date-based checks: 30, 14, 7, 3, 1, 0 days, then expired. */
export function dayBucket(daysLeft: number | null | undefined): string {
  if (daysLeft == null) return "x";
  if (daysLeft < 0) return "expired";
  for (const t of [0, 1, 3, 7, 14, 30]) if (daysLeft <= t) return String(t);
  return "far";
}

export interface PrevState { level: Level; summary: string; baseline: string | null; confirmations: number; alerted_key: string | null }

export interface Decision {
  store: boolean;              // write the new state
  level: Level;
  summary: string;
  confirmations: number;
  baseline: string | null;
  alertedKey: string | null;
  alert: null | { type: "problem" | "recovered" | "change"; level: Level; message: string };
  needsRecheck: boolean;
}

/**
 * Pure decision logic. Problems must be seen on two consecutive runs before alerting
 * (avoids false alarms from a single network blip); a transient "unknown" never
 * overwrites a known state; fingerprint changes (nameservers, MX/SPF/DMARC) are
 * reported once after being seen twice.
 */
export function decide(prev: PrevState | null, r: CheckResult): Decision {
  if (r.level === "unknown") {
    if (prev && prev.level !== "unknown") {
      return { store: false, level: prev.level, summary: prev.summary, confirmations: prev.confirmations, baseline: prev.baseline, alertedKey: prev.alerted_key, alert: null, needsRecheck: true };
    }
    return { store: true, level: "unknown", summary: r.summary, confirmations: 0, baseline: prev?.baseline ?? null, alertedKey: prev?.alerted_key ?? null, alert: null, needsRecheck: true };
  }

  const sameAsPrev = !!prev && prev.level === r.level;
  const confirmations = r.level === "ok" ? 2 : sameAsPrev ? Math.min(prev!.confirmations + 1, 99) : 1;
  const confirmed = confirmations >= 2;
  let alertedKey = prev?.alerted_key ?? null;
  let alert: Decision["alert"] = null;

  // Baseline / change detection.
  let baseline = prev?.baseline ?? null;
  let base: { fp: string; pending?: string; seen?: number } | null = null;
  try { base = baseline ? JSON.parse(baseline) : null; } catch { base = null; }
  let changeRecheck = false;
  if (r.fingerprint !== undefined) {
    if (!base) {
      base = { fp: r.fingerprint };
    } else if (r.fingerprint === base.fp) {
      base = { fp: base.fp };
    } else if (base.pending === r.fingerprint && (base.seen ?? 0) >= 1) {
      const message = describeChange(r, base.fp);
      if (message && (r.kind === "dns" || r.kind === "email")) {
        alert = { type: "change", level: message.level, message: message.text };
      }
      base = { fp: r.fingerprint };
    } else {
      base = { fp: base.fp, pending: r.fingerprint, seen: 1 };
      changeRecheck = true;
    }
    baseline = JSON.stringify(base);
  }

  if (confirmed) {
    const key = r.level === "ok" ? null : `${r.level}:${dayBucket(r.daysLeft)}`;
    if (key && key !== alertedKey) {
      alert = { type: "problem", level: r.level, message: r.summary };
      alertedKey = key;
    } else if (!key && alertedKey) {
      if (!alert) alert = { type: "recovered", level: "ok", message: r.summary };
      alertedKey = null;
    }
  }
  return { store: true, level: r.level, summary: r.summary, confirmations, baseline, alertedKey, alert, needsRecheck: !confirmed || changeRecheck };
}

function describeChange(r: CheckResult, oldFp: string): { level: Level; text: string } | null {
  if (r.kind === "dns") {
    return { level: "warn", text: `Nameservers changed from ${oldFp || "(none)"} to ${r.fingerprint || "(none)"}. If nobody planned a DNS move, check the domain account now.` };
  }
  if (r.kind === "email") {
    let old: any = {};
    try { old = JSON.parse(oldFp); } catch { /* ignore */ }
    const cur: any = r.data;
    if (old.mx?.length && !cur.mx?.length) {
      return { level: "critical", text: `MX records were removed — email sent to this domain will now bounce. Previous MX: ${old.mx.join(", ")}` };
    }
    const parts: string[] = [];
    if (JSON.stringify(old.mx) !== JSON.stringify(cur.mx)) parts.push(`MX: ${(old.mx || []).join(", ") || "none"} → ${(cur.mx || []).join(", ") || "none"}`);
    if (JSON.stringify(old.spf) !== JSON.stringify(cur.spf)) parts.push(`SPF: ${(old.spf || []).join(" | ") || "none"} → ${(cur.spf || []).join(" | ") || "none"}`);
    if (JSON.stringify(old.dmarc) !== JSON.stringify(cur.dmarc)) parts.push(`DMARC: ${(old.dmarc || []).join(" | ") || "none"} → ${(cur.dmarc || []).join(" | ") || "none"}`);
    return parts.length ? { level: "warn", text: `Email DNS records changed. ${parts.join("; ")}` } : null;
  }
  return null;
}

interface SiteRow { id: number; user_id: number; host: string; label: string | null; fail_streak: number; report_token: string }

export async function processSite(env: Env, site: SiteRow, results?: CheckResult[]): Promise<{ status: Level; alerts: number }> {
  results = results ?? (await runAllChecks(env, site.host));
  const prevRows = await env.DB.prepare("SELECT * FROM check_state WHERE site_id = ?").bind(site.id).all<any>();
  const prevBy = new Map<string, PrevState>(prevRows.results.map((r) => [r.kind, r]));
  const alerts: { kind: string; type: string; level: Level; message: string }[] = [];
  const stmts: D1PreparedStatement[] = [];
  let needsRecheck = false;
  let anyUnknown = false;
  const levels: Level[] = [];
  const t = now();

  for (const r of results) {
    const prev = prevBy.get(r.kind) ?? null;
    const d = decide(prev, r);
    needsRecheck ||= d.needsRecheck;
    if (r.level === "unknown") anyUnknown = true;
    levels.push(d.level);
    if (d.store) {
      stmts.push(env.DB.prepare(
        `INSERT INTO check_state (site_id, kind, level, summary, data, baseline, confirmations, alerted_key, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(site_id, kind) DO UPDATE SET level=excluded.level, summary=excluded.summary, data=excluded.data,
           baseline=excluded.baseline, confirmations=excluded.confirmations, alerted_key=excluded.alerted_key, updated_at=excluded.updated_at`
      ).bind(site.id, r.kind, d.level, d.summary, JSON.stringify(r.data), d.baseline, d.confirmations, d.alertedKey, t));
    }
    if (d.alert) {
      // Every confirmed problem, reminder, change and recovery goes into the site's history.
      alerts.push({ kind: r.kind, ...d.alert });
      stmts.push(env.DB.prepare("INSERT INTO events (site_id, at, kind, level, message) VALUES (?, ?, ?, ?, ?)").bind(site.id, t, r.kind, d.alert.level, d.alert.type === "recovered" ? `Resolved: ${d.alert.message}` : d.alert.message));
    }
  }

  const status = levels.reduce<Level>((a, b) => (LEVEL_RANK[b] > LEVEL_RANK[a] ? b : a), "ok");
  const failStreak = anyUnknown ? site.fail_streak + 1 : 0;
  const next = needsRecheck ? t + Math.min(15 * MINUTE * 2 ** Math.min(site.fail_streak, 4), 6 * HOUR) : t + DAY;
  stmts.push(env.DB.prepare("UPDATE sites SET status = ?, last_checked_at = ?, next_check_at = ?, fail_streak = ? WHERE id = ?").bind(status, t, next, failStreak, site.id));
  await env.DB.batch(stmts);

  if (alerts.length) await queueAlerts(env, site, alerts);
  return { status, alerts: alerts.length };
}

async function queueAlerts(env: Env, site: SiteRow, alerts: { kind: string; type: string; level: Level; message: string }[]) {
  const user = await env.DB.prepare("SELECT email, plan, alert_webhook, alerts_enabled FROM users WHERE id = ?").bind(site.user_id).first<any>();
  if (!user) return;
  const worst = alerts.some((a) => a.level === "critical") ? "critical" : alerts.some((a) => a.type !== "recovered") ? "warn" : "ok";
  const icon = worst === "critical" ? "🔴" : worst === "warn" ? "🟠" : "🟢";
  const name = site.label ? `${site.label} (${site.host})` : site.host;
  const subject = `${icon} ${site.host}: ${alerts.length === 1 ? alerts[0].message : `${alerts.length} updates`}`.slice(0, 150);
  const lines = alerts.map((a) => `${a.type === "recovered" ? "✅ Resolved" : a.level === "critical" ? "🔴 Critical" : "🟠 Warning"} — ${KIND_LABEL[a.kind as keyof typeof KIND_LABEL] ?? a.kind}: ${a.message}`);
  const link = `${env.APP_URL}/sites/${site.id}`;
  const text = `${name}\n\n${lines.join("\n")}\n\nDetails: ${link}\n\nYou get this because you monitor ${site.host} with ${env.APP_NAME}. Turn alerts off in ${env.APP_URL}/settings`;
  const html = `<div style="font-family:system-ui,sans-serif;max-width:560px"><h2 style="margin:0 0 12px">${esc(name)}</h2>${lines.map((l) => `<p style="margin:6px 0">${esc(l)}</p>`).join("")}<p><a href="${esc(link)}">View details</a></p><p style="color:#666;font-size:12px">You get this because you monitor ${esc(site.host)} with ${esc(env.APP_NAME)}. <a href="${esc(env.APP_URL)}/settings">Alert settings</a></p></div>`;
  if (user.alerts_enabled) await enqueueEmail(env, user.email, subject, { html, text });
  if (user.alert_webhook && PLANS[user.plan as PlanId]?.webhooks) await enqueueWebhook(env, user.alert_webhook, `*${name}*\n${lines.join("\n")}\n${link}`);
}

async function setHealth(env: Env, key: string, value: unknown) {
  await env.DB.prepare("INSERT OR REPLACE INTO system_health (key, value, updated_at) VALUES (?, ?, ?)").bind(key, JSON.stringify(value), now()).run();
}

export async function adminNotice(env: Env, key: string, subject: string, text: string, throttleMs = 6 * HOUR) {
  if (!env.ADMIN_EMAIL) return;
  const last = await env.DB.prepare("SELECT updated_at FROM system_health WHERE key = ?").bind(`notice:${key}`).first<{ updated_at: number }>();
  if (last && now() - last.updated_at < throttleMs) return;
  await setHealth(env, `notice:${key}`, subject);
  await enqueueEmail(env, env.ADMIN_EMAIL, `[${env.APP_NAME} ops] ${subject}`, { text, html: `<pre style="font-family:monospace">${esc(text)}</pre>` });
}

export async function runCron(env: Env): Promise<Record<string, unknown>> {
  const started = now();
  const summary: Record<string, unknown> = {};
  try {
    summary.outbox = await deliverOutbox(env, 4);

    const batch = Math.max(1, Number(env.CHECK_BATCH || 4));
    const due = await env.DB.prepare(
      `SELECT s.id, s.user_id, s.host, s.label, s.fail_streak, s.report_token FROM sites s
       WHERE s.paused = 0 AND s.next_check_at <= ? ORDER BY s.next_check_at LIMIT ?`
    ).bind(started, batch).all<SiteRow>();
    if (due.results.length) {
      // Lease the batch so an overlapping run does not check the same sites.
      await env.DB.prepare(`UPDATE sites SET next_check_at = ? WHERE id IN (${due.results.map(() => "?").join(",")})`).bind(started + 10 * MINUTE, ...due.results.map((s) => s.id)).run();
    }
    let checked = 0, errors = 0, alerts = 0;
    await Promise.all(due.results.map(async (site) => {
      try {
        const r = await processSite(env, site);
        checked++; alerts += r.alerts;
      } catch (e) {
        errors++;
        console.error("site check failed", site.host, e);
        await env.DB.prepare("UPDATE sites SET fail_streak = fail_streak + 1, next_check_at = ? WHERE id = ?").bind(now() + 30 * MINUTE, site.id).run();
      }
    }));
    summary.checked = checked; summary.errors = errors; summary.alerts = alerts;

    summary.reports = await queueMonthlyReports(env);
    await maintenance(env);
    summary.health = await selfCheck(env);
  } catch (e) {
    summary.fatal = String((e as Error)?.message || e);
    console.error("cron failed", e);
  }
  summary.ms = now() - started;
  await setHealth(env, "cron_last_run", { at: started, ...summary });
  return summary;
}

async function queueMonthlyReports(env: Env): Promise<number> {
  const month = new Date().toISOString().slice(0, 7);
  const users = await env.DB.prepare(
    "SELECT id, email, brand_name FROM users WHERE monthly_report = 1 AND (last_report_month IS NULL OR last_report_month < ?) AND created_at < ? LIMIT 5"
  ).bind(month, now() - 7 * DAY).all<any>();
  for (const u of users.results) {
    await env.DB.prepare("UPDATE users SET last_report_month = ? WHERE id = ?").bind(month, u.id).run();
    const sites = await env.DB.prepare("SELECT id, host, label, status, report_token FROM sites WHERE user_id = ? ORDER BY host").bind(u.id).all<any>();
    if (!sites.results.length) continue;
    const since = now() - 31 * DAY;
    const ev = await env.DB.prepare("SELECT COUNT(*) AS n FROM events e JOIN sites s ON s.id = e.site_id WHERE s.user_id = ? AND e.at >= ?").bind(u.id, since).first<{ n: number }>();
    const counts = { ok: 0, warn: 0, critical: 0, other: 0 } as Record<string, number>;
    for (const s of sites.results) counts[s.status in counts ? s.status : "other"]++;
    const rows = sites.results.map((s: any) => `${s.status === "ok" ? "✅" : s.status === "critical" ? "🔴" : s.status === "warn" ? "🟠" : "⚪"} ${s.label ? `${s.label} — ` : ""}${s.host}: ${env.APP_URL}/r/${s.report_token}`);
    const text = `Your monthly ${env.APP_NAME} summary\n\n${sites.results.length} sites monitored · ${counts.ok} healthy · ${counts.warn} warnings · ${counts.critical} critical · ${ev?.n ?? 0} status changes in the last 31 days.\n\nShareable client reports (send these to your clients):\n${rows.join("\n")}\n\nDashboard: ${env.APP_URL}/dashboard\nStop these summaries: ${env.APP_URL}/settings`;
    const html = `<div style="font-family:system-ui,sans-serif;max-width:620px"><h2>Your monthly ${esc(env.APP_NAME)} summary</h2><p><b>${sites.results.length}</b> sites · <b>${counts.ok}</b> healthy · <b>${counts.warn}</b> warnings · <b>${counts.critical}</b> critical · ${ev?.n ?? 0} status changes in 31 days.</p><p>Shareable client reports:</p><ul>${sites.results.map((s: any, i: number) => `<li><a href="${esc(`${env.APP_URL}/r/${s.report_token}`)}">${esc(rows[i].split(": ")[0])}</a></li>`).join("")}</ul><p><a href="${esc(env.APP_URL)}/dashboard">Open dashboard</a> · <a href="${esc(env.APP_URL)}/settings">Stop these summaries</a></p></div>`;
    await enqueueEmail(env, u.email, `Monthly website health summary — ${counts.critical ? `${counts.critical} critical` : "all clear"}`, { html, text });
  }
  return users.results.length;
}

async function maintenance(env: Env) {
  // Light cleanup, at most once an hour.
  const last = await env.DB.prepare("SELECT updated_at FROM system_health WHERE key = 'maintenance'").first<{ updated_at: number }>();
  if (last && now() - last.updated_at < HOUR) return;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now()),
    env.DB.prepare("DELETE FROM login_tokens WHERE expires_at < ?").bind(now() - DAY),
    env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(now() - DAY),
    env.DB.prepare("DELETE FROM outbox WHERE status IN ('sent','logged') AND created_at < ?").bind(now() - 30 * DAY),
    env.DB.prepare("DELETE FROM events WHERE at < ?").bind(now() - 400 * DAY),
    env.DB.prepare("INSERT OR REPLACE INTO system_health (key, value, updated_at) VALUES ('maintenance', '\"ok\"', ?)").bind(now()),
  ]);
}

export async function healthSnapshot(env: Env) {
  const cron = await env.DB.prepare("SELECT value, updated_at FROM system_health WHERE key = 'cron_last_run'").first<{ value: string; updated_at: number }>();
  const overdue = (await env.DB.prepare("SELECT COUNT(*) AS n FROM sites WHERE paused = 0 AND next_check_at < ?").bind(now() - 2 * HOUR).first<{ n: number }>())?.n ?? 0;
  const failedOutbox = (await env.DB.prepare("SELECT COUNT(*) AS n FROM outbox WHERE status = 'failed' AND created_at > ?").bind(now() - DAY).first<{ n: number }>())?.n ?? 0;
  const pendingOutbox = (await env.DB.prepare("SELECT COUNT(*) AS n FROM outbox WHERE status = 'pending'").first<{ n: number }>())?.n ?? 0;
  const unknown = (await env.DB.prepare("SELECT COUNT(*) AS n FROM check_state WHERE level = 'unknown'").first<{ n: number }>())?.n ?? 0;
  const totalStates = (await env.DB.prepare("SELECT COUNT(*) AS n FROM check_state").first<{ n: number }>())?.n ?? 0;
  const cronAgeMin = cron ? Math.round((now() - cron.updated_at) / MINUTE) : null;
  const problems: string[] = [];
  if (cronAgeMin === null || cronAgeMin > 10) problems.push(`scheduled checks have not run for ${cronAgeMin ?? "∞"} minutes`);
  if (overdue > 0) problems.push(`${overdue} sites overdue for checking by 2h+ (raise CHECK_BATCH or upgrade the Workers plan)`);
  if (failedOutbox > 0) problems.push(`${failedOutbox} alert deliveries failed permanently in the last 24h`);
  if (totalStates > 20 && unknown / totalStates > 0.2) problems.push(`${unknown}/${totalStates} checks are in an unknown state (a data source may be down)`);
  return { ok: problems.length === 0, problems, cronAgeMin, overdue, failedOutbox, pendingOutbox, unknownChecks: unknown, lastRun: cron ? JSON.parse(cron.value) : null };
}

async function selfCheck(env: Env) {
  const h = await healthSnapshot(env);
  // Cron age is ~0 inside a cron run, so only the other problems apply here.
  const problems = h.problems.filter((p) => !p.startsWith("scheduled checks"));
  if (problems.length) await adminNotice(env, "health", "Health check found problems", `Problems:\n- ${problems.join("\n- ")}\n\nAdmin: ${env.APP_URL}/admin`);
  return { ok: problems.length === 0, problems };
}
