import type { Env } from "./env";
import { fetchT, now, MINUTE, DAY, normalizeHost } from "./util";

export interface EmailBody { html: string; text: string }

export async function enqueueEmail(env: Env, to: string, subject: string, body: EmailBody): Promise<void> {
  await env.DB.prepare("INSERT INTO outbox (channel, target, subject, body, next_attempt_at, created_at) VALUES ('email', ?, ?, ?, ?, ?)")
    .bind(to, subject, JSON.stringify(body), now(), now()).run();
}

export async function enqueueWebhook(env: Env, url: string, text: string): Promise<void> {
  await env.DB.prepare("INSERT INTO outbox (channel, target, subject, body, next_attempt_at, created_at) VALUES ('webhook', ?, NULL, ?, ?, ?)")
    .bind(url, JSON.stringify({ text, content: text.slice(0, 1900) }), now(), now()).run();
}

export function validWebhookUrl(u: string): boolean {
  try {
    const url = new URL(u);
    return url.protocol === "https:" && normalizeHost(url.hostname) === url.hostname && u.length <= 500;
  } catch {
    return false;
  }
}

async function sendEmail(env: Env, to: string, subject: string, body: EmailBody): Promise<"sent" | "logged"> {
  if (!env.RESEND_API_KEY) {
    console.log(`[email:dev] to=${to} subject=${subject}\n${body.text}`);
    return "logged";
  }
  const res = await fetchT("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, html: body.html, text: body.text }),
  }, 10_000);
  if (!res.ok) throw new Error(`Resend HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return "sent";
}

async function sendWebhook(url: string, body: string): Promise<void> {
  const res = await fetchT(url, { method: "POST", headers: { "content-type": "application/json" }, body }, 10_000);
  if (!res.ok) throw new Error(`Webhook HTTP ${res.status}`);
}

/** Sends due messages with exponential backoff; enforces a daily email cap to stay inside the free email tier. */
export async function deliverOutbox(env: Env, limit = 4): Promise<{ sent: number; failed: number; deferred: number }> {
  const due = await env.DB.prepare("SELECT * FROM outbox WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY id LIMIT ?").bind(now(), limit).all<any>();
  const cap = Number(env.EMAIL_DAILY_CAP || 90);
  const dayStart = Math.floor(now() / DAY) * DAY;
  let sentToday = (await env.DB.prepare("SELECT COUNT(*) AS n FROM outbox WHERE channel = 'email' AND status IN ('sent','logged') AND next_attempt_at >= ?").bind(dayStart).first<{ n: number }>())?.n ?? 0;
  const stats = { sent: 0, failed: 0, deferred: 0 };
  for (const m of due.results) {
    try {
      if (m.channel === "email") {
        const isAdmin = env.ADMIN_EMAIL && m.target === env.ADMIN_EMAIL;
        if (sentToday >= cap && !(isAdmin && sentToday < cap + 10)) {
          await env.DB.prepare("UPDATE outbox SET next_attempt_at = ? WHERE id = ?").bind(dayStart + DAY + 5 * MINUTE, m.id).run();
          stats.deferred++;
          continue;
        }
        const r = await sendEmail(env, m.target, m.subject, JSON.parse(m.body));
        sentToday++;
        await env.DB.prepare("UPDATE outbox SET status = ?, attempts = attempts + 1, next_attempt_at = ? WHERE id = ?").bind(r, now(), m.id).run();
      } else {
        await sendWebhook(m.target, m.body);
        await env.DB.prepare("UPDATE outbox SET status = 'sent', attempts = attempts + 1, next_attempt_at = ? WHERE id = ?").bind(now(), m.id).run();
      }
      stats.sent++;
    } catch (e) {
      const attempts = m.attempts + 1;
      const failed = attempts >= 6;
      await env.DB.prepare("UPDATE outbox SET attempts = ?, status = ?, last_error = ?, next_attempt_at = ? WHERE id = ?")
        .bind(attempts, failed ? "failed" : "pending", String((e as Error)?.message || e).slice(0, 300), now() + 2 ** attempts * MINUTE, m.id).run();
      if (failed) stats.failed++;
    }
  }
  return stats;
}
