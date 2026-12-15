import type { Env, PlanId } from "./env";
import { PLANS } from "./env";
import { normalizeHost, randomToken, now } from "./util";

export function siteLimit(plan: string, bonus: number): number {
  return (PLANS[plan as PlanId]?.sites ?? 3) + (bonus || 0);
}

export async function addSites(env: Env, userId: number, input: string): Promise<{ added: string[]; invalid: string[]; overLimit: string[]; duplicate: string[] }> {
  const user = await env.DB.prepare("SELECT plan, bonus_sites FROM users WHERE id = ?").bind(userId).first<{ plan: string; bonus_sites: number }>();
  const limit = siteLimit(user!.plan, user!.bonus_sites);
  const count = (await env.DB.prepare("SELECT COUNT(*) AS n FROM sites WHERE user_id = ?").bind(userId).first<{ n: number }>())!.n;
  const out = { added: [] as string[], invalid: [] as string[], overLimit: [] as string[], duplicate: [] as string[] };
  const tokens = input.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean).slice(0, 600);
  let slots = limit - count;
  const seen = new Set<string>();
  for (const raw of tokens) {
    // Optional "label=host" or "host label" is not supported to keep input simple; labels are edited later.
    const host = normalizeHost(raw);
    if (!host) { out.invalid.push(raw.slice(0, 80)); continue; }
    if (seen.has(host)) continue;
    seen.add(host);
    if (slots <= 0) { out.overLimit.push(host); continue; }
    const r = await env.DB.prepare("INSERT OR IGNORE INTO sites (user_id, host, created_at, report_token) VALUES (?, ?, ?, ?)")
      .bind(userId, host, now(), randomToken(18)).run();
    if (r.meta.changes) { out.added.push(host); slots--; } else out.duplicate.push(host);
  }
  return out;
}

/** Pauses sites beyond the plan's limit (newest first) and resumes paused sites that fit again. */
export async function enforcePlanLimits(env: Env, userId: number) {
  const user = await env.DB.prepare("SELECT plan, bonus_sites FROM users WHERE id = ?").bind(userId).first<{ plan: string; bonus_sites: number }>();
  if (!user) return;
  const limit = siteLimit(user.plan, user.bonus_sites);
  const sites = await env.DB.prepare("SELECT id, paused FROM sites WHERE user_id = ? ORDER BY created_at, id").bind(userId).all<{ id: number; paused: number }>();
  const stmts = sites.results.map((s, i) => {
    const shouldPause = i >= limit ? 1 : 0;
    return s.paused === shouldPause ? null : env.DB.prepare("UPDATE sites SET paused = ?, next_check_at = 0 WHERE id = ?").bind(shouldPause, s.id);
  }).filter(Boolean) as D1PreparedStatement[];
  if (stmts.length) await env.DB.batch(stmts);
}
