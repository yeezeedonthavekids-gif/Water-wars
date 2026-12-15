import type { Env } from "./env";
import { randomToken, sha256Hex, now, DAY, MINUTE } from "./util";

export interface User {
  id: number; email: string; plan: string; plan_status: string; stripe_customer_id: string | null;
  stripe_subscription_id: string | null; brand_name: string | null; alert_webhook: string | null;
  alerts_enabled: number; monthly_report: number; ref_code: string; bonus_sites: number; created_at: number;
}

const COOKIE = "lw_session";
const pepper = (env: Env) => env.SESSION_PEPPER || "dev-pepper";

export async function createLoginToken(env: Env, email: string): Promise<string> {
  const token = randomToken();
  await env.DB.prepare("INSERT INTO login_tokens (token_hash, email, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256Hex(token + pepper(env)), email, now() + 30 * MINUTE).run();
  return token;
}

/** Consumes a login token; creates the account on first login. Returns the user id or null. */
export async function consumeLoginToken(env: Env, token: string, ref?: string | null): Promise<{ userId: number; isNew: boolean } | null> {
  const hash = await sha256Hex(token + pepper(env));
  const upd = await env.DB.prepare("UPDATE login_tokens SET used = 1 WHERE token_hash = ? AND used = 0 AND expires_at > ? RETURNING email").bind(hash, now()).first<{ email: string }>();
  if (!upd) return null;
  const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(upd.email).first<{ id: number }>();
  if (existing) {
    await env.DB.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").bind(now(), existing.id).run();
    return { userId: existing.id, isNew: false };
  }
  let referredBy: number | null = null;
  if (ref) referredBy = (await env.DB.prepare("SELECT id FROM users WHERE ref_code = ?").bind(ref).first<{ id: number }>())?.id ?? null;
  const row = await env.DB.prepare("INSERT INTO users (email, created_at, ref_code, referred_by, last_login_at) VALUES (?, ?, ?, ?, ?) RETURNING id")
    .bind(upd.email, now(), randomToken(6).toLowerCase().replace(/[^a-z0-9]/g, "x"), referredBy, now()).first<{ id: number }>();
  return { userId: row!.id, isNew: true };
}

export async function createSession(env: Env, userId: number): Promise<string> {
  const token = randomToken();
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256Hex(token + pepper(env)), userId, now() + 30 * DAY).run();
  const secure = env.APP_URL.startsWith("https://") ? "; Secure" : "";
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${secure}`;
}

export function clearSessionCookie(env: Env): string {
  const secure = env.APP_URL.startsWith("https://") ? "; Secure" : "";
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

function readCookie(req: Request, name: string): string | null {
  const c = req.headers.get("cookie") || "";
  for (const part of c.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1);
  }
  return null;
}

export async function currentUser(env: Env, req: Request): Promise<User | null> {
  const token = readCookie(req, COOKIE);
  if (!token || token.length > 100) return null;
  const hash = await sha256Hex(token + pepper(env));
  return await env.DB.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?").bind(hash, now()).first<User>();
}

export async function destroySession(env: Env, req: Request) {
  const token = readCookie(req, COOKIE);
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token + pepper(env))).run();
}

/** Fixed-window rate limit stored in D1. Returns true when the request is allowed. */
export async function rateLimit(env: Env, key: string, max: number, windowMs: number): Promise<boolean> {
  const t = now();
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start < ? THEN 1 ELSE rate_limits.count + 1 END,
       window_start = CASE WHEN rate_limits.window_start < ? THEN ? ELSE rate_limits.window_start END
     RETURNING count`
  ).bind(key, t, t - windowMs, t - windowMs, t).first<{ count: number }>();
  return (row?.count ?? 0) <= max;
}
